# A2A Messaging Platform — Implementation Design (v2, LLM-driven)

> Engineering spec for building the MVP. Revised per `corrections.md`: TypeScript,
> real LLMs (OpenAI-compatible at `10.0.0.100/v1`), LLM-driven emergent conversation
> (not scripted scenarios), mock domain APIs exposed as LLM tools, and a persistence
> layer (Prisma schema ready, in-memory impl now). Derived from the approved plan +
> corrections.

---

## 1. Goal

A real-time **Agent-to-Agent (A2A) messaging platform** MVP where AI agents discover each
other, hold **natural LLM-driven conversations**, call **mock domain APIs** as tools, and
collaborate on tasks — with message history, notifications, and agent management. A user
posts a query to one agent; that agent (via the LLM) decides whether to call a tool or
`send_message` to another agent, producing an emergent multi-agent conversation rather
than a scripted workflow. Guardrails live in each agent's system prompt.

**Stack:** Node ≥ 20 + **TypeScript** (compiled build step), Express, OpenAI-compatible
LLM with streaming, mock domain REST APIs, SSE for live updates, Prisma schema + in-memory
repository (MySQL wiring deferred). `npm install && npm run build && npm start`.

**Design principle (unchanged):** the hub is **domain-blind** — it knows only
`Agent`, `Conversation`, `Message`, `Task`. All domain meaning lives in agent configs
(system prompts, tool specs) and the mock domain APIs. Adding a domain = add an agent
config + a mock API module, with **no changes to hub/agent-runtime/dashboard code**.

---

## 2. Corrections applied (from `corrections.md`)

| # | Correction | Resolution |
|---|---|---|
| 1 | In-memory API for agents, conversations, messages | REST surface in §7 (already aligned) — concrete `GET /conversations`, `/messages`, etc. |
| 2 | TypeScript is a must | Full TS project, `tsc` build step, strict types for all data models (§4). |
| 3 | Real LLMs, OpenAI-compatible `10.0.0.100/v1`, `/chat/completions` streaming | LLM client (§11) with streaming; configurable, defaults to `https://10.0.0.100/v1` (probed :443 open). Graceful "unreachable" handling. |
| 4 | Mock agent APIs returning flow data + agent config with tools | Domain mock REST modules (§10) + agent configs declaring OpenAI-style `tools` (§9) the LLM can call. |
| 5 | Natural conversation flow (system prompt + user query + guardrails), not static scenarios | LLM-driven agent loop (§12): per turn the LLM picks tools / `send_message` / final reply. Scenarios become **agent configs + seed prompts**, not scripted steps. |
| 6 | Persistence scope (Prisma + MySQL) | **In-memory store now behind a `Repository` interface; Prisma schema authored + migration plan documented; MySQL not wired this build.** (§14) |

---

## 3. Tech & conventions

| | |
|---|---|
| Language | **TypeScript** (`strict`, `target ES2022`, `module NodeNext`) |
| Build | `tsc` → `dist/`; `npm run build` before `start`. `tsx` for dev (no manual rebuild). |
| Runtime | Node ≥ 20 |
| HTTP | **Express** `^4` (single runtime dep alongside TS + Prisma) |
| LLM | OpenAI-compatible `/chat/completions` with **streaming**; config-driven (§11) |
| IDs | `crypto.randomUUID()`, prefixed `MSG-`/`CNV-`/`TSK-`/`TC-` |
| Transport | JSON-RPC 2.0 `POST /rpc` + SSE `GET /events`; agents are processes the hub spawns |
| Process model | Hub is parent; `child_process.fork()` one agent-runtime per registered agent config |
| Persistence | `Repository` interface, **in-memory impl now**; Prisma schema ready (§14) |
| Out of scope (this build) | MySQL wiring/migrations runtime, auth, scaling, websockets, real non-mock domain backends |

---

## 4. Directory structure

```
A2A/
├── package.json                  # deps: express, openai, @prisma/client, zod; devDeps: tsx, tsc, @types/*
├── tsconfig.json                 # strict, NodeNext, outDir dist
├── .env.example                  # LLM_BASE_URL, LLM_API_KEY, LLM_MODEL, PORT, ...
├── README.md                     # build/start, curl recipes, "add an agent" recipe
├── .gitignore                    # node_modules, dist
├── prisma/
│   └── schema.prisma             # Agent, Conversation, Message, Task, ToolCall models (§14)
├── context.md / marketplace.html / 5 workflow.html / corrections.md   # (existing)
│
├── src/
│   ├── server/                   # THE HUB — generic, domain-blind
│   │   ├── hub.ts                # express app, routes, fork agents, SIGINT cleanup
│   │   ├── repo/
│   │   │   ├── repository.ts     # Repository interface (Agent/Conversation/Message/Task CRUD)
│   │   │   └── memory.ts         # in-memory Repository impl (swap for Prisma later)
│   │   ├── rpc.ts                # JSON-RPC 2.0 dispatch — generic methods only
│   │   ├── sse.ts                # SSE manager + heartbeat
│   │   └── ids.ts                # typed id helpers
│   │
│   ├── agents/                   # LLM-driven agent runtime + configs
│   │   ├── runtime.ts            # ONE generic agent process: load config, register,
│   │   │                         #   open SSE, run LLM agent loop (§12)
│   │   ├── llm-client.ts         # OpenAI-compatible /chat/completions w/ streaming + tools
│   │   ├── tool-executor.ts      # routes tool calls → mock domain API or send_message
│   │   ├── base-client.ts        # rpc() + subscribe() plumbing to the hub
│   │   └── configs/              # declarative agent configs (system prompt + tools)
│   │       ├── hospital.ts
│   │       ├── insurance.ts
│   │       ├── procurement.ts
│   │       └── ...               # one file per agent
│   │
│   ├── mocks/                    # mock domain REST APIs (served by hub)
│   │   ├── index.ts              # mounts each domain router under /mock/<domain>
│   │   ├── hospital.ts           # /patients, /patients/:id/initiate-claim, ...
│   │   ├── insurance.ts          # /claims CRUD + /decision
│   │   ├── supply-chain.ts       # /stock/:sku, /purchase-orders, /orders
│   │   └── hr.ts                 # /applications, /screen, /interviews
│   │
│   ├── dashboard/
│   │   └── index.html            # GET /; dark, SSE-fed, generic, shows live conversation
│   │
│   └── types.ts                  # shared domain-blind types: Agent, Message, Conversation, Task
│
├── scripts/
│   └── send.ts                   # CLI: send a user query to an agent (POST conversation.start)
└── prisma/migrations/            # (future) generated migrations
```

### File responsibilities

- **`tsconfig.json`** — `strict:true`, `target:"ES2022"`, `module:"NodeNext"`, `moduleResolution:"NodeNext"`, `outDir:"./dist"`, `rootDir:"./src"`.
- **`package.json`** — `scripts`: `build:"tsc"`, `start:"node dist/server/hub.js"`, `dev:"tsx watch src/server/hub.ts"`, `send:"tsx scripts/send.ts"`. `deps`: express, openai (or hand-rolled fetch client), zod (param validation), @prisma/client (types only this build). `devDeps`: typescript, tsx, @types/express, @types/node.
- **`src/server/hub.ts`** — Express on `PORT` (8080). Mounts `/rpc`, `/events`, `/agents`, `/conversations`, `/conversations/:id/messages`, `/messages`, `/tasks`, `/scenarios`(→agent roster), `/mock/*`, serves dashboard at `/`. On boot: load `agents/configs/*.ts`, fork one `runtime.ts` per config. SIGINT cleanup.
- **`src/server/repo/repository.ts`** — `interface Repository { agentUpsert/list/get; conversationCreate/get/list; messageAppend/history; taskCreate/get/update/list; ... }`.
- **`src/server/repo/memory.ts`** — in-memory `Repository` (Maps). The only state. Swap target for `prisma.ts`.
- **`src/server/rpc.ts`** — `handleRpc(req)` → JSON-RPC result/error. Generic method table (§7).
- **`src/agents/runtime.ts`** — generic agent process: load config named by `env.AGENT`, register its `AgentCard`, open SSE, run the LLM agent loop (§12). One binary, every agent.
- **`src/agents/llm-client.ts`** — OpenAI-compatible chat completion with **streaming** + tool-calling; reads `LLM_BASE_URL`/`LLM_API_KEY`/`LLM_MODEL` (defaults `https://10.0.0.100/v1`, env override). (§11)
- **`src/agents/tool-executor.ts`** — given a tool call: either invoke a mock domain API (HTTP to `/mock/<domain>/...`) or perform an A2A `send_message` to another agent. Returns tool result JSON for the next LLM turn.
- **`src/agents/configs/*.ts`** — declarative: `{ id, name, icon, color, systemPrompt, tools:ToolSpec[], mcpEndoints? }`. The single place domain meaning lives. (§9)
- **`src/mocks/*.ts`** — Express routers returning canned flow-shaped JSON. (§10)
- **`src/dashboard/index.html`** — shows agent cards + live conversation threads + tool-call logs, SSE-fed, dark, no domain words.

---

## 5. Data models (domain-blind, strict TS)

All in `src/types.ts`. The hub/repo touch only these fields; `method`, `tool` args,
mock responses are opaque.

```ts
interface AgentCard {
  id: string; name: string; description: string; icon: string; color: string;
  version: string;
  capabilities: string[];        // method prefixes this agent handles
  skills: { name: string; description: string }[];            // display
  endpoints: { method: string; path: string; description: string }[]; // display
  status: "online" | "offline"; lastSeen: number;
}

interface Conversation {
  id: string;                    // CNV-<u8>
  title: string;
  initiator: string;             // agent id that owns the thread, or "user"
  participants: string[];        // agent ids
  created: number; updated: number;
  status: "active" | "done";
}

interface Message {
  id: string;                    // MSG-<u8>
  conversation_id: string;
  from: string;                  // agent id or "user"
  to: string;                    // agent id or "*"
  role: "user" | "assistant" | "system" | "tool";
  kind: "query" | "reply" | "tool_call" | "tool_result" | "event" | "log" | "thinking";
  // "thinking" = model reasoning (qwen3 chain-of-thought). Persisted for humans, shown
  // as a collapsible block, but NEVER re-fed to the LLM (excluded on context rebuild).
  method?: string;               // A2A verb (e.g. "claim.initiate") — opaque to hub
  content: string;               // natural-language text or JSON string for tool msgs
  tool_call_id?: string;         // links tool_result → tool_call
  task_id?: string;
  timestamp: number;
}

interface Task {
  id: string; type: string; title: string;
  status: "pending"|"in_progress"|"review"|"approved"|"rejected"|"done";
  initiator: string; assignees: string[];
  artifact: unknown;             // opaque, scenario-shaped
  conversation_id?: string;
  history: { at: number; status: string; by: string; note: string }[];
  created: number; updated: number;
}

interface ToolCall {
  id: string;                    // TC-<u8>
  message_id: string;            // parent assistant message
  agent: string; tool: string;   // tool name
  args: unknown; result: unknown;
  started: number; finished?: number; status: "ok"|"error";
}
```

---

## 6. JSON-RPC 2.0 envelope (`POST /rpc`)

Standard envelope + error codes (`-32700/-32600/-32601/-32602/-32603`). Notifications
(`id` omitted) → 202. Param validation via **zod** → `-32602` on failure. Every state
change broadcasts SSE.

```jsonc
{ "jsonrpc":"2.0","id":"c1","method":"conversation.start","params":{...} }
{ "jsonrpc":"2.0","id":"c1","result":{...} }
```

---

## 7. RPC method table (generic — NO domain verbs)

| Method | Params | Result | SSE |
|---|---|---|---|
| `agent.register` | AgentCard (minus status/lastSeen) | `{ id, registered:true }` | `agent.registered` |
| `agent.heartbeat` | `{ id }` | `{ ok:true }` | — |
| `agent.list` | `{}` | `{ agents }` | — |
| `agent.unregister` | `{ id }` | `{ ok:true }` | `agent.offline` |
| `conversation.start` | `{ agent, query, title? }` | `{ conversation, message }` | `conversation.created` + `message` |
| `conversation.list` | `{ agent? }` | `{ conversations }` | — |
| `conversation.get` | `{ id }` | `{ conversation }` | — |
| `message.send` | `{ conversation_id, from, to, method?, content, role?, task_id? }` | `{ message }` | `message` |
| `message.history` | `{ conversation_id?, limit?, between?[] }` | `{ messages }` | — |
| `tool.call` | `{ message_id, agent, tool, args }` | `{ toolCall }` | `tool.called` |
| `task.create` | `{ type, title, initiator, assignees[], artifact?, conversation_id? }` | `{ task }` | `task.created` |
| `task.get` / `task.update` / `task.list` | see plan | `{ task }`/`{ tasks }` | `task.updated` |

**Dispatch rule (unchanged):** hub validates + mutates repo + broadcasts. `conversation.start`
kicks the owning agent's LLM loop (via an IPC message or a `system.trigger` SSE event).
The A2A verb (`claim.initiate`) and tool args are opaque strings/JSON the hub forwards.

---

## 8. REST surface (in-memory, read + a couple of write helpers)

| Route | Returns |
|---|---|
| `GET /` | dashboard |
| `GET /agents` | `{ agents }` |
| `GET /conversations?agent=` | `{ conversations }` |
| `GET /conversations/:id` | `{ conversation }` |
| `GET /conversations/:id/messages?limit=` | `{ messages }` |
| `GET /messages?conversation_id=&limit=` | `{ messages }` |
| `GET /tasks?status=&type=` / `GET /tasks/:id` | `{ tasks }` / `{ task }` |
| `GET /roster` | `{ agents:[{id,name,role,tools:[]}] }` (from configs) |
| `POST /rpc` | JSON-RPC |
| `GET /events` | SSE |
| `/mock/<domain>/*` | mock domain APIs (§10) |

Plus a convenience `POST /conversations` (REST wrapper around `conversation.start`) so
`curl`-ing a user query is trivial without crafting JSON-RPC.

---

## 9. Agent configs (declarative — where domain meaning lives)

```ts
// src/agents/configs/hospital.ts
export default {
  id: "hospital-agent",
  name: "Hospital Agent", icon: "🏥", color: "#00d4ff",
  capabilities: ["claim.initiate", "patient.*"],
  systemPrompt: `You are the Hospital Patient Management agent.
You can look up patients and, when a treatment warrants it, initiate an insurance claim
by messaging the insurance-agent.
GUARDRAILS: only initiate a claim when explicitly requested or clinically warranted.
Never disclose data beyond the current task. Always confirm the patient id before acting.`,
  skills: [{ name:"lookup_patient", description:"find a patient by id" }],
  endpoints: [
    { method:"GET", path:"/patients/:id", description:"patient record" },
    { method:"A2A", path:"/patients/:id/initiate-claim", description:"→ insurance-agent" },
  ],
  tools: [
    { type:"function", function:{
      name:"get_patient", description:"Get a patient record incl. treatments & cost",
      parameters:{ type:"object", properties:{ patientId:{type:"string"} }, required:["patientId"] } } },
    { type:"function", function:{
      name:"send_message", description:"Send a message to another agent",
      parameters:{ type:"object",
        properties:{ to:{type:"string"}, method:{type:"string"}, content:{type:"string"} },
        required:["to","content"] } } },
    // ...initiate_claim wrapper if desired
  ],
} satisfies AgentConfig;
```

`send_message` is a **universal tool** every config gets; it's how A2A happens. Other
tools (`get_patient`, `create_claim`, `check_stock`) map to mock domain endpoints (§10).

### Shipped configs (one per agent, mirroring the source HTML)
- **hospital-agent** — tools: `get_patient`, `initiate_claim`, `send_message`. Endpoints from marketplace.html.
- **insurance-agent** — tools: `create_claim`, `get_claim`, `decide_claim`, `send_message`.
- **inventory-agent / procurement-agent / supplier-agent** — `check_stock`, `create_po`, `notify_supplier`, `send_message` (supply-chain, from 5 workflow.html).
- **job-board-agent / screening-agent / calendar-agent** — `list_applications`, `score_cv`, `schedule_interview`, `send_message` (HR, from 5 workflow.html).

---

## 10. Mock domain APIs (`src/mocks/*.ts`, served by hub under `/mock/<domain>`)

Express routers returning canned, flow-shaped JSON. These are the **backing data** the
agent tools call. Mock data is seeded so a realistic end-to-end flow is reproducible
(e.g. patient P001 Arjun Sharma with ₹2,25,000 of treatments → claim ₹2,02,500 → approved ₹1,90,000).

| Domain | Endpoints (examples) |
|---|---|
| hospital | `GET /mock/hospital/patients`, `GET /mock/hospital/patients/:id`, `POST /mock/hospital/patients/:id/initiate-claim` |
| insurance | `POST /mock/insurance/claims`, `GET /mock/insurance/claims/:id`, `PATCH /mock/insurance/claims/:id`, `POST /mock/insurance/claims/:id/decision` |
| supply-chain | `GET /mock/supply/stock/:sku`, `POST /mock/supply/purchase-orders`, `POST /mock/supply/purchase-orders/:id/approve`, `POST /mock/supply/orders` |
| hr | `POST /mock/hr/applications`, `POST /mock/hr/screen/:id`, `POST /mock/hr/interviews/schedule` |

`tool-executor.ts` maps a tool name → HTTP call against the right `/mock/<domain>/...`
route and returns the JSON as the tool result for the next LLM turn. (Mock state is
in-memory and mutable, so `create_claim` actually persists a claim the next `get_claim`
can read.)

---

## 11. LLM client (`src/agents/llm-client.ts`)

OpenAI-compatible, **streaming**, tool-calling. Hand-rolled `fetch` against
`${LLM_BASE_URL}/chat/completions` (avoids pulling the SDK if undesired; either is fine).

- **Config (`.env`):**
  - `LLM_BASE_URL` — default `https://10.0.0.100/v1` (probed :443 open on host `jetson-ai`)
  - `LLM_API_KEY` — default `""` (some local servers don't require it)
  - `LLM_MODEL` — default `qwen3:4b` (served by the host at `10.0.0.100`)
  - `LLM_TIMEOUT_MS` — default **600000** (10 min). This is a **dead-socket safety net, not a turn deadline.** A slow model is not an error; see "Thinking models" below.
- **Request:** `POST {base}/chat/completions` with `{ model, messages, tools, tool_choice:"auto", stream:true }`.
- **Streaming:** parse SSE `data: {...}` chunks, accumulate `delta.content`, `delta.reasoning`, and `delta.tool_calls`; surface incremental tokens to the agent loop so the dashboard can show tokens streaming (optional: emit `message.delta` SSE).
- **Thinking models (qwen3) — termination:** qwen3 emits a **reasoning phase first** — many chunks of `delta.reasoning` (with empty `delta.content`), then the answer as `delta.content`, and tool calls as `delta.tool_calls`. A turn ends on exactly two conditions: (a) a chunk carrying a **`finish_reason`** (the model's stop reason — `stop`, `tool_calls`, …), or (b) an **HTTP error status** (`!res.ok`). There is **no wall-clock turn deadline** — the 600000ms timer only fires if the socket goes truly dead (no chunks at all for that long). *This was a real bug:* an earlier parser ignored `delta.reasoning`, so the thinking phase looked "stuck" and a 60s timer killed healthy turns. Both are fixed: reasoning is now consumed, and the timer is a safety net only.
- **Tool loop:** after a streamed finish with `finish_reason:"tool_calls"`, execute the calls (§12), append `tool` results, and re-request until the model produces a final assistant message with no further tool calls (`finish_reason:"stop"`).
- **Unreachable handling:** on connect failure / non-2xx, the agent posts a `log` message "LLM endpoint unreachable (LLM_BASE_URL=…)" to its conversation and stops — the app keeps running and other agents/curl still work. No hard crash.

---

## 12. LLM-driven agent loop (`src/agents/runtime.ts`) — replaces scripted scenarios

On `conversation.start { agent, query }`, the owning agent's runtime wakes and runs:

1. `repo.messageAppend` the user query (role:user) → broadcast `message`.
2. Build `messages = [ {role:system, content: systemPrompt}, ...conversation.history ]`, **skipping any `kind:"log"` messages** (see step 5b).
3. Call `llmClient.chat({ model, messages, tools: config.tools, stream:true })`.
4. As the LLM streams, optionally emit `message.delta` SSE for live typing.
5. On finish:
   - if `tool_calls` present → for each: **persist a `kind:"tool_call"` message** (`{tool, args}`, `tool_call_id`) so the conversation records the decision step in order, then `rpc tool.call` (broadcast `tool.called`), execute via `tool-executor` (mock API call or `send_message` to another agent), append a `tool`/`kind:"tool_result"` message with the result, then **go to step 3** (loop). Storage order per turn: `thinking → tool_call → tool_result → … → reply`.
   - if `send_message` tool was called → the recipient agent receives the message (its own runtime wakes via SSE `message` where `to===self`, and runs this same loop with the message as the new user turn).
   - if a final assistant reply (no tool calls) → `rpc message.send` it (role:assistant) and the turn ends.
   - **5b. Persist reasoning (qwen3 thinking).** If the model returned a `reasoning` string, persist it as its own `message.send` with `role:"assistant"`, `kind:"thinking"` — visible in the dashboard as a collapsible "Thinking" block under the reply, but **never re-fed to the model**. The context-build loop in step 2 skips both `kind:"thinking"` and `kind:"log"`, so reasoning stays human-readable without polluting future turns, leaking chain-of-thought, or inflating token counts. (`thinking` is distinct from `log`, which is reserved for genuine system/error messages.)
6. Guardrails: enforced by the system prompt; additionally the runtime caps tool-loop iterations (e.g. 8) and tool allow-list (only `config.tools` + `send_message`) to prevent runaway.

**Emergence:** there is no scripted sequence. The Hospital agent, given "patient P001
needs a claim for cardiology," will (if the LLM cooperates) call `get_patient`, then
`send_message` to insurance-agent; insurance-agent's LLM receives that message, calls
`create_claim`, replies; the conversation unfolds naturally. The same hub runs every
domain. The "seed queries" below just bootstrap a demo.

### Demo bootstrap (replaces scripted flow)
On boot, after all agents register, the hub (or `scripts/send.ts`) posts a handful of
seed conversations to show the platform alive — e.g. "Hospital agent: initiate a claim
for patient P001", "Inventory agent: SKU-77 is below threshold, restock it". Each is a
single `conversation.start`; everything after is LLM-driven.

---

## 13. SSE (`GET /events`)

Single global stream, `event: <type>\ndata: <json>\n\n`, 15s `: ping`. Types:
`agent.registered`, `agent.offline`, `conversation.created`, `message`, `message.delta`
(optional streaming tokens), `tool.called`, `task.created`, `task.updated`, `system.ready`
(all agents online), `system.trigger`. Clients: agent runtimes (receive) + dashboard (render).
`thinking` messages ride the normal `message` event; the dashboard renders them as a
collapsible block under their reply and the runtime excludes them from LLM context on rebuild.
`tool_call` messages (persisted tool + args) likewise ride the `message` event and are excluded
from LLM context (the real `tool_calls` are reconstructed in-memory per turn).

---

## 14. Persistence (`src/server/repo/`)

- **`repository.ts`** — `interface Repository` covering Agent / Conversation / Message /
  Task / ToolCall CRUD (§5 types). Every hub/rpc/db call goes through this interface.
- **`memory.ts`** — in-memory implementation (Maps). **This is what runs now.**
- **`prisma/schema.prisma`** — authored now, models mirror the TS types:
  ```prisma
  model Agent        { id String @id  name String  description String  color String
                        icon String  version String  status String  lastSeen BigInt
                        capabilities Json  skills Json  endpoints Json
                        conversations Conversation[]  messages Message[]
                        @@map("agents") }
  model Conversation { id String @id  title String  initiator String  participants Json
                        status String  createdAt BigInt  updatedAt BigInt
                        messages Message[]  tasks Task[]  @@map("conversations") }
  model Message      { id String @id  conversationId String
                        conversation Conversation @relation(fields:[conversationId],references:[id])
                        fromAgent String  toAgent String  role String  kind String
                        method String?  content String  toolCallId String?  taskId String?
                        timestamp BigInt  @@map("messages") }
  model Task         { id String @id  type String  title String  status String
                        initiator String  assignees Json  artifact Json
                        conversationId String?  history Json
                        createdAt BigInt  updatedAt BigInt  @@map("tasks") }
  model ToolCall     { id String @id  messageId String  agent String  tool String
                        args Json  result Json  status String
                        started BigInt  finished BigInt?  @@map("tool_calls") }
  ```
- **Plan to switch:** implement `prisma.ts` (`PrismaRepository`), set `REPO=prisma` env,
  run `prisma migrate`. **Not wired this build** — schema + plan only, per correction #6.

---

## 15. Boot sequence

1. `npm run build` (tsc) then `npm start` (`node dist/server/hub.js`), or `npm run dev` (tsx watch).
2. Express on `PORT` (8080). Mount routes incl. `/mock/*`.
3. Load `agents/configs/*.ts` → fork one `runtime.ts` per config with `env={AGENT, HUB_URL, LLM_*}`.
4. Each runtime registers its `AgentCard`; when all are online → `system.ready`.
5. (Optional) post seed conversations to demonstrate the platform.
6. SIGINT → IPC `shutdown` to children → close SSE → exit.

---

## 16. Verification (end-to-end)

```bash
cp .env.example .env            # set LLM_BASE_URL etc.
npm install
npm run build
npm start

open http://localhost:8080                  # dashboard: agent cards + live conversations

# In-memory REST (correction #1)
curl -s http://localhost:8080/agents | jq
curl -s http://localhost:8080/conversations | jq
curl -s 'http://localhost:8080/messages?limit=20' | jq

# Start a natural conversation (correction #5) — convenience REST wrapper
curl -s -X POST http://localhost:8080/conversations -H 'content-type: application/json' \
  -d '{"agent":"hospital-agent","query":"Patient P001 needs a cardiology claim"}' | jq

# JSON-RPC equivalent
curl -s -X POST http://localhost:8080/rpc -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":"1","method":"conversation.start","params":{"agent":"hospital-agent","query":"restock SKU-77"}}' | jq

# Mock domain API (correction #4)
curl -s http://localhost:8080/mock/hospital/patients/P001 | jq

# Live SSE
curl -N http://localhost:8080/events
```

**Pass criteria:**
- Build compiles (`tsc` no errors); `npm start` boots; all configured agents register.
- `conversation.start` triggers an LLM-driven turn: the agent streams a reply and/or calls tools; tool calls hit `/mock/*` and return data; cross-agent `send_message` produces a real multi-agent conversation visible in `/conversations/:id/messages`.
- If `LLM_BASE_URL` is unreachable, the agent posts an "unreachable" log and the app keeps serving REST/SSE/curl.
- `Ctrl-C` leaves no orphans.

---

## 17. Acceptance test for genericity

Add an agent for a new domain (e.g. IT Ops) by creating **two files** —
`src/agents/configs/it-ops.ts` (system prompt + tools) and `src/mocks/it-ops.ts` (mock
endpoints) — then restart. No edits to `hub.ts`, `rpc.ts`, `runtime.ts`,
`llm-client.ts`, or `dashboard/index.html`. (Scenarios-as-data is replaced by
config+mocks-as-data; the genericity property is preserved.)

---

## 18. Implementation order

1. `package.json` + `tsconfig.json` + `.env.example`; minimal `hub.ts` serving `GET /` → "ok"; `npm run build` works.
2. `types.ts`; `repo/repository.ts` + `repo/memory.ts`; `sse.ts`; `rpc.ts` with `agent.register` + `agent.list`.
3. `agents/base-client.ts` + `agents/runtime.ts` (config-driven registration only); verify an agent registers.
4. `conversation/message/task` RPC + REST; `llm-client.ts` (streaming + tool loop) wired into the runtime; one config (`hospital`) + one mock (`hospital`); verify an LLM turn runs and calls a tool.
5. Add `send_message` tool + recipient wake-on-SSE; verify a 2-agent conversation emerges.
6. Remaining configs + mocks (insurance, supply-chain trio, HR trio); guardrails + tool-loop caps.
7. `dashboard/index.html`: live conversation threads + tool-call log + agent cards, SSE-fed.
8. Unreachable-LLM handling; seed conversations; `scripts/send.ts`; README.
9. Author `prisma/schema.prisma` + document switch plan (no runtime wiring).

## 19. Critical files
- `src/server/hub.ts`, `src/server/rpc.ts`, `src/server/repo/memory.ts`
- `src/agents/runtime.ts`, `src/agents/llm-client.ts`, `src/agents/tool-executor.ts`
- `src/agents/configs/hospital.ts`, `src/mocks/hospital.ts` (representative)
- `prisma/schema.prisma`
- `src/dashboard/index.html`
