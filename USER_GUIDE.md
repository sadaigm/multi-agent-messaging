# A2A Platform — User Guide

Step-by-step guide to running the platform and watching AI agents talk to each other.
No prior setup beyond Node.js ≥ 20 and access to the LLM endpoint.

> This guide walks you through **starting the platform** and executing **three complete
> agent-to-agent business flows** (Hospital × Insurance, Supply Chain, HR Recruitment),
> plus how to build your own.

---

## Table of contents

1. [Prerequisites](#1-prerequisites)
2. [Start the platform](#2-start-the-platform)
3. [Open the dashboard](#3-open-the-dashboard)
4. [Understand what you're looking at](#4-understand-what-youre-looking-at)
5. [Flow 1 — Hospital × Insurance (claim lifecycle)](#5-flow-1--hospital--insurance-claim-lifecycle)
6. [Flow 2 — Supply Chain (automated reorder)](#6-flow-2--supply-chain-automated-reorder)
7. [Flow 3 — HR Recruitment (screening pipeline)](#7-flow-3--hr-recruitment-screening-pipeline)
8. [Talk to any agent directly](#8-talk-to-any-agent-directly)
9. [Add your own agent + domain](#9-add-your-own-agent--domain)
10. [Troubleshooting](#10-troubleshooting)

---

## 1. Prerequisites

- **Node.js ≥ 20** (`node -v`)
- The **LLM endpoint** reachable — by default `https://10.0.0.100/v1` serving `qwen3:4b`.
  (Self-signed certs are allowed by default; see `.env` if you need to change this.)

Nothing else. No database, no Docker, no API keys (unless your LLM requires one).

---

## 2. Start the platform

From the project folder (`/home/sadai/Documents/ai/A2A`):

```bash
# (one time) configure — defaults already point at the local LLM
cp .env.example .env

# (one time) install dependencies
npm install

# (one time) compile TypeScript
npm run build

# start the hub (boots the dashboard + all agents + seeds demo flows)
npm start
```

You should see logs like:

```
[hub] A2A platform on http://localhost:8080
[hospital-agent] registered (model=qwen3:4b)
[hospital-agent] ready — listening for messages
... (8 agents total) ...
[hub] seeded hospital-agent: CNV-...
[hub] seeded inventory-agent: CNV-...
[hub] seeded job-board-agent: CNV-...
```

> The `npm start` command auto-seeds **3 demo conversations** so you see activity
> immediately. Leave this terminal running.

**Notes**
- A warning like `Setting NODE_TLS_REJECT_UNAUTHORIZED... makes TLS insecure` is
  **expected** — it's the local LLM's self-signed certificate being allowed.
- `qwen3:4b` is a *thinking* model; each turn may take 10–40s while it reasons.
- To stop the platform: press **Ctrl-C** in the terminal. (See
  [Troubleshooting](#10-troubleshooting) if a restart complains the port is in use.)

---

## 3. Open the dashboard

In your browser:

# 👉 http://localhost:8080

---

## 4. Understand what you're looking at

| Section | What it shows |
|---|---|
| **Hero stats** | Live counts: agents online, messages sent, tasks, tool calls |
| **Conversation launcher** | Dropdown to pick an agent + a text box to type a query |
| **Agent cards** | One card per agent (8 total), colored by domain, showing capabilities |
| **Conversation feed** (left) | Live message stream for the selected conversation — updates over SSE as agents talk |
| **Tasks** (right) | Cross-agent tasks and their status (pending → in_progress → done) |

**How a conversation unfolds** (this is the core A2A mechanism):

1. You (or a seed) send a query to one agent.
2. That agent uses the LLM to decide what to do.
3. It may **call a tool** (e.g. `get_patient`) → result appears in the feed as a `tool_result`.
4. It may **send a message to another agent** (the `send_message` tool) → the other agent
   wakes up and runs its own LLM turn.
5. Replies ripple back and forth until the agent calls `finish`.

Each `→` arrow in the feed is one agent-to-agent (A2A) hop. That's the whole point.

---

## 5. Flow 1 — Hospital × Insurance (claim lifecycle)

**Scenario:** A patient finishes treatment. The Hospital agent looks them up, computes the
claimable amount, and asks the Insurance agent to create and decide on the claim.

**Pre-seeded automatically on startup.** If you want to trigger it yourself:

### Option A — from the dashboard
1. In the **Conversation launcher**, select **🏥 Hospital Agent**.
2. Type:
   ```
   Patient P001 needs an insurance claim for their cardiology treatment. Please initiate it.
   ```
3. Click **Start Conversation →**.
4. Watch the **Conversation feed** (left).

### Option B — from the terminal
```bash
npm run send -- hospital-agent "Patient P001 needs an insurance claim for their cardiology treatment. Please initiate it."
```

### What you should see (the A2A chain)
| Step | From → To | Tool / Message | Detail |
|---|---|---|---|
| 1 | user → hospital-agent | query | the request |
| 2 | hospital-agent (tool) | `get_patient(P001)` | reads Arjun Sharma's record |
| 3 | hospital-agent (tool) | `initiate_claim(P001)` | computes ₹2,25,000 total → ₹2,02,500 claimable (90%) |
| 4 | **hospital-agent → insurance-agent** | `send_message` `claim.initiate` | hands the payload to Insurance |
| 5 | insurance-agent (tool) | `create_claim(...)` | creates `CLM-2026-…` (status Pending) |
| 6 | insurance-agent (tool) | `decide_claim(...)` | approves ~₹1,90,000 |
| 7 | **insurance-agent → hospital-agent** | `send_message` | returns the claim id + decision |
| 8 | hospital-agent → user | reply | summarises the outcome |

> Exact amounts/IDs are generated by the mock APIs and surfaced verbatim by the agents.
> `qwen3:4b` may occasionally short-cut steps — that's normal for a small model; re-run if a
> flow stalls.

---

## 6. Flow 2 — Supply Chain (automated reorder)

**Scenario:** Stock for a part is low. The Inventory agent checks it, asks Procurement to
raise a PO, Procurement asks the Supplier to dispatch, and confirmation flows back.

**Pre-seeded automatically.** To trigger manually:

### Dashboard
1. Select **📊 Inventory Agent**.
2. Type:
   ```
   Check SKU-77 stock and reorder if it's low.
   ```
3. Click **Start Conversation →**.

### Terminal
```bash
npm run send -- inventory-agent "Check SKU-77 stock and reorder if it's low."
```

### The A2A chain (3 agents)
| Step | From → To | Tool / Message | Detail |
|---|---|---|---|
| 1 | user → inventory-agent | query | check & reorder SKU-77 |
| 2 | inventory-agent (tool) | `check_stock(SKU-77)` | onHand 12 < threshold 50 → reorderQty ~88 |
| 3 | **inventory-agent → procurement-agent** | `send_message` `reorder.trigger` | asks for a PO |
| 4 | procurement-agent (tool) | `create_po(SKU-77, qty)` | creates `PO-77xx` |
| 5 | procurement-agent (tool) | `approve_po(PO-77xx)` | approves it |
| 6 | **procurement-agent → supplier-agent** | `send_message` `po.created` | asks to dispatch |
| 7 | supplier-agent (tool) | `receive_order(PO-77xx)` | marks dispatched, ETA 2 days |
| 8 | **supplier-agent → inventory-agent** | `send_message` `dispatch.confirmed` | confirms ETA |
| 9 | inventory-agent → user | reply | "reordered, ETA 2d" |

---

## 7. Flow 3 — HR Recruitment (screening pipeline)

**Scenario:** A job application arrives. The Job Board routes it to Screening, which scores
the CV; if shortlisted, Screening asks the Calendar agent to book an interview.

**Pre-seeded automatically.** To trigger manually:

### Dashboard
1. Select **📢 Job Board Agent**.
2. Type:
   ```
   Show applications and start screening for the most promising one.
   ```
3. Click **Start Conversation →**.

### Terminal
```bash
npm run send -- job-board-agent "Show applications and start screening for the most promising one."
```

### The A2A chain (3 agents)
| Step | From → To | Tool / Message | Detail |
|---|---|---|---|
| 1 | user → job-board-agent | query | screen the best application |
| 2 | job-board-agent (tool) | `list_applications()` | finds APP-501 (Priya Nair, 7 yrs exp) |
| 3 | **job-board-agent → screening-agent** | `send_message` `application.received` | routes APP-501 |
| 4 | screening-agent (tool) | `screen_application(APP-501)` | scores CV → shortlisted |
| 5 | **screening-agent → calendar-agent** | `send_message` `cv.scored` | asks to schedule |
| 6 | calendar-agent (tool) | `schedule_interview(APP-501)` | books slot, sends invites |
| 7 | **calendar-agent → screening-agent** | `send_message` `interview.scheduled` | returns slot |
| 8 | screening-agent → user | reply | "interview booked for …" |

---

## 8. Talk to any agent directly

You can ask any of the 8 agents anything (not just the scripted flows):

### From the dashboard
Pick the agent in the dropdown, type your question, click **Start Conversation →**.

### Via REST (JSON-RPC 2.0)
```bash
curl -X POST http://localhost:8080/rpc -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":"1","method":"conversation.start",
       "params":{"agent":"insurance-agent","query":"List your open claims."}}'
```

### Via the convenience REST endpoint
```bash
curl -X POST http://localhost:8080/conversations -H 'content-type: application/json' \
  -d '{"agent":"insurance-agent","query":"List your open claims."}'
```

The response includes the new `conversation id`. Watch it live in the dashboard, or fetch
the history:

```bash
curl http://localhost:8080/conversations/<CONVERSATION_ID>/messages
```

---

## 9. Add your own agent + domain

This is the "works for any agents" test. Two files, restart, done — no hub/runtime/dashboard
edits.

### Step 1 — create the agent config
`src/agents/configs/my-agent.ts`:

```ts
import type { AgentConfig } from "./types.js";
import { finishTool, sendMessageTool } from "./types.js";

export default {
  id: "my-agent",
  name: "My Agent",
  description: "Does something useful.",
  icon: "🛠️",
  color: "#22d3ee",
  capabilities: ["mything.*"],
  skills: [{ name: "do_thing", description: "does the thing" }],
  endpoints: [{ method: "GET", path: "/things/:id", description: "get a thing" }],
  systemPrompt: `You are My Agent. Use do_thing when asked. Be brief. Call finish when done.`,
  tools: [
    {
      type: "function",
      function: {
        name: "do_thing",
        description: "Fetch a thing by id.",
        parameters: {
          type: "object",
          properties: { thingId: { type: "string" } },
          required: ["thingId"],
        },
      },
      executor: {
        kind: "mock",
        domain: "mydomain",
        method: "GET",
        path: "/things/:thingId",
      },
    },
    sendMessageTool,
    finishTool,
  ],
} satisfies AgentConfig;
```

### Step 2 — create the mock API
`src/mocks/my-domain.ts`:

```ts
import { Router } from "express";
export const myDomainRouter = Router();

myDomainRouter.get("/things/:id", (req, res) => {
  res.json({ id: req.params.id, name: "Sample Thing", value: 42 });
});
```

### Step 3 — register the mock + config
- Mount it in `src/mocks/index.ts`:
  ```ts
  import { myDomainRouter } from "./my-domain.js";
  mocksRouter.use("/mydomain", myDomainRouter);
  ```
- Add the config in `src/agents/configs/index.ts` `allConfigs` array:
  ```ts
  import myAgent from "./my-agent.js";
  export const allConfigs = [ /* ...existing */, myAgent ];
  ```

### Step 4 — rebuild & restart
```bash
npm run build && npm start
```

Your agent appears in the dashboard. Talk to it:

```bash
npm run send -- my-agent "Look up thing T-1."
```

---

## 10. Troubleshooting

### "Port 8080 is already in use" on restart
A previous hub didn't release the port. Find and stop it:
```bash
# what's holding the port?
ss -ltnp | grep :8080
# kill by pid (replace <pid>)
kill -9 <pid>
# or kill all hub/runtime processes
pkill -f "dist/server/hub.js"; pkill -f "dist/agents/runtime.js"
```
Then `npm start` again.

### An agent replies "LLM endpoint unreachable"
The hub can't reach the LLM. Check:
```bash
curl -k https://10.0.0.100/v1/models      # should list models incl. qwen3:4b
```
- If this fails, the endpoint is down or `LLM_BASE_URL` is wrong (edit `.env`).
- Confirm `LLM_MODEL=qwen3:4b` (or a model the `/models` list actually serves).
- Self-signed cert errors are handled automatically; if you turned off
  `LLM_ALLOW_SELF_SIGNED`, set it back to `true`.

### A conversation stalls or loops
`qwen3:4b` is small and can be inconsistent with tools. Options:
- **Re-run the conversation** (models are non-deterministic).
- **Use a bigger model:** set `LLM_MODEL` in `.env` to a larger one the host serves
  (check `GET ${LLM_BASE_URL}/models` — e.g. `Qwen3.5-9B:latest`, `functiongemma:latest`).
- **Raise the tool-loop cap:** `LLM_MAX_TOOL_ITERS=12` (default 8).

### Nothing appears in the dashboard feed
- Confirm the hub is still running and the agents registered (check the terminal logs).
- The dashboard needs the browser to reach `http://localhost:8080/events` (SSE). Check
  your browser's network tab — the `/events` request should stay open/pending.
- Seeded flows take time on a thinking model — wait ~30–60s.

### TypeScript build errors
```bash
npm run build
```
If it reports errors after you edited a config, fix them before `npm start` — the hub runs
the compiled `dist/`.

---

## Quick reference

| Want to… | Do this |
|---|---|
| Start the platform | `npm start` |
| Start with hot reload (dev) | `npm run dev` |
| Send a query (CLI) | `npm run send -- <agent-id> "<query>"` |
| Re-seed the 3 demo flows | `npm run seed` |
| See all agents | `curl http://localhost:8080/agents` |
| See conversations | `curl http://localhost:8080/conversations` |
| See a conversation's messages | `curl http://localhost:8080/conversations/<id>/messages` |
| Live event stream (SSE) | `curl -N http://localhost:8080/events` |
| Available models on the LLM | `curl -k https://10.0.0.100/v1/models` |
