# A2A Platform

A real-time **Agent-to-Agent (A2A) messaging platform** MVP. AI agents discover each
other, hold **natural LLM-driven conversations**, call **mock domain APIs** as tools, and
collaborate on tasks — with a live dashboard, message history, and JSON-RPC + SSE
transport.

Built with **TypeScript + Express**, an OpenAI-compatible LLM (default `qwen3:4b` at
`https://10.0.0.100/v1`), in-memory state behind a `Repository` interface, and a Prisma
schema ready for MySQL.

> Design spec: [`A2A_IMPL_DESIGN.md`](./A2A_IMPL_DESIGN.md). Original intent: [`context.md`](./context.md).

## Quick start

```bash
cp .env.example .env          # defaults point at the local LLM (qwen3:4b)
npm install
npm run build                 # tsc → dist/
npm start                     # http://localhost:8080
```

Open **http://localhost:8080** — 8 sample agents register across 3 domains (Hospital ×
Insurance, Supply Chain, HR). By default the hub also seeds 3 demo conversations so you
see messages flow immediately.

For development with live reload: `npm run dev`.

## Send a query

```bash
# REST convenience wrapper (simplest)
curl -X POST http://localhost:8080/conversations -H 'content-type: application/json' \
  -d '{"agent":"hospital-agent","query":"Patient P001 needs a cardiology claim. Initiate it."}'

# JSON-RPC 2.0 equivalent
curl -X POST http://localhost:8080/rpc -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":"1","method":"conversation.start",
       "params":{"agent":"hospital-agent","query":"Look up patient P001."}}'

# CLI helper
npm run send -- hospital-agent "Initiate a claim for P001"
```

## In-memory REST API

| Route | Returns |
|---|---|
| `GET /agents` | registered agent cards |
| `GET /conversations?agent=` | conversations (optionally filtered) |
| `GET /conversations/:id` | one conversation |
| `GET /conversations/:id/messages?limit=` | message history |
| `GET /messages?conversation_id=&limit=&between=a,b` | messages |
| `GET /tasks?status=&type=` · `GET /tasks/:id` | tasks |
| `GET /roster` | all known agents + their tools (from configs) |
| `POST /rpc` | JSON-RPC 2.0 dispatch |
| `GET /events` | SSE stream (agents, messages, tasks, tool calls) |
| `/mock/<domain>/*` | mock domain APIs (hospital, insurance, supply, hr) |

## How it works

- **Hub** (`src/server/`) is **domain-blind** — it only knows Agent, Conversation,
  Message, Task. It serves REST, JSON-RPC, and SSE.
- **Agent runtime** (`src/agents/runtime.ts`) is ONE generic process, forked once per
  config. On a query, it runs an LLM agent loop: stream a completion → execute any tool
  calls (mock API or `send_message` to another agent) → append results → repeat until a
  final reply or `finish`, capped at `LLM_MAX_TOOL_ITERS`.
- **Agent configs** (`src/agents/configs/*.ts`) hold each agent's system prompt + tool
  specs. This is the only place domain meaning lives.
- **Mock APIs** (`src/mocks/*.ts`) are the backing data the tools call.

### Add a new domain (the genericity test)

Create two files and restart — no edits to hub/runtime/dashboard:

1. `src/agents/configs/<my-agent>.ts` — system prompt + tools (with `executor: { kind:"mock", ... }`).
2. `src/mocks/<my-domain>.ts` — an Express router; mount it in `src/mocks/index.ts`.

## Configuration (`.env`)

| Var | Default | Purpose |
|---|---|---|
| `PORT` | `8080` | hub port |
| `LLM_BASE_URL` | `https://10.0.0.100/v1` | OpenAI-compatible endpoint |
| `LLM_API_KEY` | _(empty)_ | bearer token if the server requires one |
| `LLM_MODEL` | `qwen3:4b` | model id |
| `LLM_TIMEOUT_MS` | `60000` | per-request timeout |
| `LLM_ALLOW_SELF_SIGNED` | `true` | allow self-signed TLS (local LLM boxes) |
| `LLM_MAX_TOOL_ITERS` | `8` | tool-loop cap per turn |
| `AGENTS` | _(all)_ | comma list to boot a subset |
| `SEED_ON_BOOT` | `true` | seed demo conversations on start |

## Persistence

In-memory now (behind `src/server/repo/repository.ts`). A Prisma schema for MySQL is
authored in [`prisma/schema.prisma`](./prisma/schema.prisma); see the header comment
there to wire it.

## Notes on the model

`qwen3:4b` is a small thinking model. Tool-calling works (OpenAI-format `tool_calls`),
but small models can be inconsistent. If reliability matters, set `LLM_MODEL` to a larger
served model (the host also exposes `Qwen3.5-9B`, `functiongemma`, etc. — check
`GET ${LLM_BASE_URL}/models`).


## Screenshots

The screenshots below show the hub dashboard with 3 conversations in progress, and a single conversation view with messages and tool calls.

### Dashboard

![Dashboard Screenshot](./screenshots/dashboard.png)

### Conversation view

![Conversation Screenshot](./screenshots/conversation.png)

### API Mock Data
![API Data Screenshot](./screenshots/api-data.png)
