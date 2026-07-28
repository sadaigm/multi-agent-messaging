import express from "express";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fork, ChildProcess } from "node:child_process";
import { repo } from "./repo/memory.js";
import { listAgentMemory } from "./repo/agent-memory.js";
import { rpcHttpHandler, setWakeFn, setExpectedAgents } from "./rpc.js";
import { sse } from "./sse.js";
import { mocksRouter } from "../mocks/index.js";
import { allConfigs } from "../agents/configs/index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 8080);
const HUB_URL = `http://localhost:${PORT}`;

const app = express();
app.use(express.json({ limit: "2mb" }));

// ── wake function: the hub forwards a conversation trigger to the owning agent child ──
const children = new Map<string, ChildProcess>(); // agentId → process
setWakeFn((conversationId, agentId, _triggerMessage) => {
  const child = children.get(agentId);
  if (child && child.connected) {
    child.send({ type: "run", conversationId, triggerMessage: _triggerMessage });
  } else {
    console.warn(`[hub] no live child for ${agentId}; conversation ${conversationId} queued but unanswered`);
  }
});

// ── routes ──
app.post("/rpc", rpcHttpHandler);

app.get("/events", (req, res) => {
  sse.addClient(res);
});

// convenience REST: start a conversation without crafting JSON-RPC
app.post("/conversations", async (req, res) => {
  const { agent, query, title, from } = req.body ?? {};
  if (!agent || !query) {
    return res.status(400).json({ error: "agent and query required" });
  }
  const { handleRpc } = await import("./rpc.js");
  const result = handleRpc({
    jsonrpc: "2.0",
    id: "rest",
    method: "conversation.start",
    params: { agent, query, title, from },
  });
  res.json(result);
});

app.get("/agents", (_req, res) => res.json({ agents: repo.listAgents() }));
app.get("/conversations", (req, res) => {
  const agent = req.query.agent as string | undefined;
  res.json({ conversations: repo.listConversations(agent) });
});
app.get("/conversations/:id", (req, res) => {
  const c = repo.getConversation(req.params.id);
  if (!c) return res.status(404).json({ error: "not found" });
  res.json({ conversation: c });
});
app.get("/conversations/:id/messages", (req, res) => {
  const limit = req.query.limit ? Number(req.query.limit) : undefined;
  res.json({ messages: repo.messageHistory({ conversationId: req.params.id, limit }) });
});
app.get("/messages", (req, res) => {
  const conversationId = req.query.conversation_id as string | undefined;
  const limit = req.query.limit ? Number(req.query.limit) : undefined;
  const between = req.query.between
    ? (String(req.query.between).split(",") as [string, string])
    : undefined;
  res.json({
    messages: repo.messageHistory({ conversationId, limit, between }),
  });
});
app.get("/tasks", (req, res) => {
  const status = req.query.status as any;
  const type = req.query.type as string | undefined;
  const initiator = req.query.initiator as string | undefined;
  res.json({ tasks: repo.listTasks({ status, type, initiator }) });
});
app.get("/tasks/:id", (req, res) => {
  const t = repo.getTask(req.params.id);
  if (!t) return res.status(404).json({ error: "not found" });
  res.json({ task: t });
});
app.get("/roster", (_req, res) =>
  res.json({
    agents: allConfigs.map((c) => ({
      id: c.id,
      name: c.name,
      icon: c.icon,
      color: c.color,
      tools: c.tools.map((t) => t.function.name),
    })),
  })
);

// Agent memory snapshots — what each agent privately remembers per conversation (the data
// fed into its LLM context). Pushed by agents via agent.memory RPC; served here for the
// /agents-data inspection page.
app.get("/agents-data", (_req, res) => {
  const memory = listAgentMemory();
  res.json({
    agents: repo.listAgents().map((a) => ({
      id: a.id,
      name: a.name,
      icon: a.icon,
      color: a.color,
      status: a.status,
      capabilities: a.capabilities,
      tools: a.skills.map((s) => s.name),
      conversations: memory[a.id] ?? [],
    })),
  });
});

// dedicated full-page agent-data view
app.get("/agents-data.html", (_req, res) => {
  res.type("html").send(loadHtml("agents-data.html"));
});

// All mock business data agents read/write — patients, claims, purchase orders, stock,
// applications. This is the data behind the tools (get_patient, create_claim, etc.) so you
// can see exactly what the agents are operating on. Calls the same mock list endpoints the
// tools use, so it reflects live mutated state (e.g. a claim an agent just created).
app.get("/api-data", async (_req, res) => {
  const get = async (path: string): Promise<any> => {
    try {
      const r = await fetch(`http://localhost:${PORT}${path}`);
      return await r.json();
    } catch {
      return null;
    }
  };
  const [patients, claims, pos, applications] = await Promise.all([
    get("/mock/hospital/patients"),
    get("/mock/insurance/claims"),
    get("/mock/supply/purchase-orders"),
    get("/mock/hr/applications"),
  ]);
  res.json({
    domains: [
      {
        key: "hospital",
        title: "Patients",
        icon: "🏥",
        description: "get_patient / initiate_claim — patient records hospital-agent reads",
        records: (patients?.patients ?? []).map((p: any) => ({ id: p.id, cells: [p.id, p.name, p.ward, p.policyNumber] })),
        columns: ["ID", "Name", "Ward", "Policy #"],
      },
      {
        key: "insurance",
        title: "Claims",
        icon: "🏦",
        description: "create_claim / decide_claim — claims insurance-agent creates & decides",
        records: (claims?.claims ?? []).map((c: any) => ({ id: c.id, cells: [c.id, c.patientId, c.patientName, c.claimedAmount, c.approvedAmount ?? "—", c.status] })),
        columns: ["Claim ID", "Patient", "Name", "Claimed", "Approved", "Status"],
      },
      {
        key: "supply-po",
        title: "Purchase Orders",
        icon: "📊",
        description: "po.create / po.approve — POs procurement creates & approves",
        records: (pos?.purchaseOrders ?? []).map((p: any) => ({ id: p.id, cells: [p.id, p.sku, p.qty, p.amount, p.supplier, p.status] })),
        columns: ["PO ID", "SKU", "Qty", "Amount", "Supplier", "Status"],
      },
      {
        key: "hr",
        title: "Applications",
        icon: "📢",
        description: "application.* / cv.score — job applications screening & calendar work on",
        records: (applications?.applications ?? []).map((a: any) => ({ id: a.id, cells: [a.id, a.candidate, a.jobId, a.yearsExp, a.score ?? "—", a.status] })),
        columns: ["App ID", "Candidate", "Job", "Yrs Exp", "Score", "Status"],
      },
    ],
  });
});

app.get("/api-data.html", (_req, res) => {
  res.type("html").send(loadHtml("api-data.html"));
});

// mock domain APIs (mounted under /mock/<domain>)
app.use("/mock", mocksRouter);

// dashboard (served from src in dev, dist in prod)
app.get("/", (_req, res) => {
  res.type("html").send(loadHtml("index.html"));
});

// dedicated full-page conversation view (deep-linkable: /c/<conversationId>)
app.get("/c/:id", (_req, res) => {
  res.type("html").send(loadHtml("conversation.html"));
});

function loadHtml(name: string): string {
  // try dist first (production), then src (dev via tsx)
  const candidates = [
    resolve(__dirname, `../dashboard/${name}`),
    resolve(process.cwd(), `src/dashboard/${name}`),
  ];
  for (const p of candidates) {
    try {
      return readFileSync(p, "utf8");
    } catch {
      /* try next */
    }
  }
  return `<h1>dashboard/${name} not found</h1>`;
}

// ── boot ──
const server = app.listen(PORT, () => {
  console.log(`[hub] A2A platform on http://localhost:${PORT}`);
  bootAgents();
});

// ── fork one runtime per config (subset via AGENTS env) ──
function bootAgents(): void {
  const filter = process.env.AGENTS?.trim();
  const configs = filter
    ? allConfigs.filter((c) =>
        filter.split(",").map((s) => s.trim()).includes(c.id)
      )
    : allConfigs;

  setExpectedAgents(configs.map((c) => c.id));

  const runtimePath = resolveRuntimePath();
  for (const c of configs) {
    const child = fork(runtimePath, [], {
      env: { ...process.env, AGENT: c.id, HUB_URL },
      stdio: "inherit",
    });
    children.set(c.id, child);
    // IPC `.send()` failures (EPIPE when a child has already exited) are emitted
    // as an async 'error' event on the child — not thrown from send(). Without a
    // listener Node rethrows and crashes the hub. No-op it; exit() handles cleanup.
    child.on("error", (err) => {
      console.log(`[hub] agent ${c.id} child error (ignored): ${err.message}`);
    });
    child.on("exit", (code) => {
      console.log(`[hub] agent ${c.id} exited (code=${code})`);
      children.delete(c.id);
    });
  }

  // seed demo conversations once everything is ready
  if (process.env.SEED_ON_BOOT !== "false") {
    setTimeout(() => seedDemos(configs.map((c) => c.id)).catch(console.error), 1500);
  }
}

function resolveRuntimePath(): string {
  // production: dist/agents/runtime.js ; dev (tsx): src/agents/runtime.ts
  const prod = resolve(__dirname, "../agents/runtime.js");
  const dev = resolve(process.cwd(), "src/agents/runtime.ts");
  try {
    readFileSync(prod);
    return prod;
  } catch {
    return dev;
  }
}

async function seedDemos(bootedIds: string[]): Promise<void> {
  // A few natural-language seeds, one per available lead agent. Demonstrates the
  // platform is alive without scripting the replies (the LLM drives everything after).
  const seeds: { agent: string; query: string }[] = [
    { agent: "hospital-agent", query: "Patient P001 needs an insurance claim for their cardiology treatment. Please initiate it." },
    { agent: "inventory-agent", query: "Check SKU-77 stock and reorder if it's low." },
    { agent: "job-board-agent", query: "Show applications and start screening for the most promising one." },
  ];
  for (const s of seeds) {
    if (bootedIds.includes(s.agent)) {
      const { handleRpc } = await import("./rpc.js");
      const r = handleRpc({
        jsonrpc: "2.0",
        id: `seed-${s.agent}`,
        method: "conversation.start",
        params: { agent: s.agent, query: s.query },
      });
      console.log(`[hub] seeded ${s.agent}: ${(r.result as any)?.conversation?.id ?? "error"}`);
      await delay(400); // stagger slightly
    }
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// ── graceful shutdown ──
let shuttingDown = false;
function shutdown(): void {
  // A second signal during shutdown = the user wants out NOW. Don't hang them on
  // a server.close() that may be waiting on a held-open HTTP keep-alive socket.
  if (shuttingDown) {
    console.log("[hub] forced exit");
    process.exit(1);
    return;
  }
  shuttingDown = true;
  console.log("[hub] shutting down... (Ctrl-C again to force)");
  // 1) best-effort IPC shutdown, and explicit SIGINT to each child (its own trap exits it)
  for (const [, child] of children) {
    if (child.connected) {
      // Use a callback so send() errors route here instead of being emitted as
      // an 'error' event (which could race an exiting child -> EPIPE -> crash).
      try {
        child.send({ type: "shutdown" }, () => {
          /* ignore send errors */
        });
      } catch {
        /* ignore */
      }
    }
    try {
      child.kill("SIGINT");
    } catch {
      /* ignore */
    }
  }
  // 2) after a grace window, force-kill anything still alive, then exit.
  // server.close() only completes once every connection ends; a held-open socket
  // (browser keep-alive, an agent's outbound HTTP) would hang it forever. So we
  // hard-exit on a timer regardless of pending connections.
  setTimeout(() => {
    for (const [, child] of children) {
      try {
        child.kill("SIGKILL");
      } catch {
        /* ignore */
      }
    }
    server.close(() => process.exit(0));
    // Safety net: if server.close() stalls, still exit.
    setTimeout(() => process.exit(0), 500);
  }, 800);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
