import { z } from "zod";
import type { Request, Response } from "express";
import {
  conversationId,
  msgId,
  taskId,
  toolCallId,
} from "./ids.js";
import { repo } from "./repo/memory.js";
import { setAgentMemory } from "./repo/agent-memory.js";
import { sse } from "./sse.js";
import type {
  AgentCard,
  Message,
  Task,
  TaskStatus,
  ToolCall,
} from "../types.js";

// ── JSON-RPC 2.0 error codes ──
const ERR = {
  PARSE: -32700,
  INVALID_REQ: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL: -32603,
} as const;

interface JRResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

// ── Zod schemas for each method's params ──
const S = {
  agentRegister: z.object({
    id: z.string(),
    name: z.string(),
    description: z.string().default(""),
    icon: z.string().default("🤖"),
    color: z.string().default("#22d3ee"),
    version: z.string().default("1.0.0"),
    capabilities: z.array(z.string()).default([]),
    skills: z
      .array(z.object({ name: z.string(), description: z.string().default("") }))
      .default([]),
    endpoints: z
      .array(
        z.object({
          method: z.string(),
          path: z.string(),
          description: z.string().default(""),
        })
      )
      .default([]),
  }),
  agentId: z.object({ id: z.string() }),

  conversationStart: z.object({
    agent: z.string(),
    query: z.string(),
    title: z.string().optional(),
    from: z.string().default("user"),
  }),
  conversationList: z.object({ agent: z.string().optional() }),
  conversationGet: z.object({ id: z.string() }),

  messageSend: z.object({
    conversation_id: z.string(),
    from: z.string(),
    to: z.string(),
    content: z.string(),
    method: z.string().optional(),
    role: z
      .enum(["user", "assistant", "system", "tool"])
      .default("assistant"),
    kind: z
      .enum(["query", "reply", "tool_call", "tool_result", "event", "log", "thinking"])
      .default("reply"),
    task_id: z.string().optional(),
    tool_call_id: z.string().optional(),
  }),
  messageHistory: z.object({
    conversation_id: z.string().optional(),
    limit: z.number().optional(),
    between: z.tuple([z.string(), z.string()]).optional(),
  }),
  messageGet: z.object({ id: z.string() }),
  // Idempotent: marks a message delivered/read. `by` is the recipient agent reporting it.
  // `emit` controls whether a receipt message (kind delivered/read, addressed back to the
  // sender) is appended + broadcast for audit/dashboard — default true.
  messageMark: z.object({
    id: z.string(),
    by: z.string(),
    state: z.enum(["delivered", "read"]),
    emit: z.boolean().default(true),
  }),

  toolCall: z.object({
    message_id: z.string().default(""),
    agent: z.string(),
    tool: z.string(),
    args: z.any().default({}),
  }),

  taskCreate: z.object({
    type: z.string(),
    title: z.string(),
    initiator: z.string(),
    assignees: z.array(z.string()),
    artifact: z.any().default({}),
    conversation_id: z.string().optional(),
  }),
  taskGet: z.object({ id: z.string() }),
  taskUpdate: z.object({
    id: z.string(),
    status: z
      .enum(["pending", "in_progress", "review", "approved", "rejected", "done"])
      .optional(),
    by: z.string().optional(),
    note: z.string().optional(),
    artifact_patch: z.any().optional(),
  }),
  taskList: z.object({
    status: z
      .enum(["pending", "in_progress", "review", "approved", "rejected", "done"])
      .optional(),
    type: z.string().optional(),
    initiator: z.string().optional(),
  }),
};

export type RpcMethod =
  | "agent.register"
  | "agent.heartbeat"
  | "agent.list"
  | "agent.memory"
  | "agent.unregister"
  | "conversation.start"
  | "conversation.list"
  | "conversation.get"
  | "message.send"
  | "message.history"
  | "message.get"
  | "message.mark"
  | "tool.call"
  | "task.create"
  | "task.get"
  | "task.update"
  | "task.list";

// Hook the hub can set: when a conversation is started (or a message arrives for an
// agent), wake that agent's LLM loop. Set by hub.ts at boot.
export type WakeFn = (
  conversationId: string,
  agentId: string,
  triggerMessage?: Message
) => void;
let wakeFn: WakeFn | undefined;
export function setWakeFn(fn: WakeFn): void {
  wakeFn = fn;
}

function ok(id: string | number | null, result: unknown): JRResponse {
  return { jsonrpc: "2.0", id, result };
}
function err(
  id: string | number | null,
  code: number,
  message: string,
  data?: unknown
): JRResponse {
  return { jsonrpc: "2.0", id, error: { code, message, data } };
}

/** Dispatch a single JSON-RPC request object. */
export function handleRpc(reqObj: unknown): JRResponse {
  if (typeof reqObj !== "object" || reqObj === null) {
    return err(null, ERR.INVALID_REQ, "Invalid request");
  }
  const r = reqObj as Record<string, unknown>;
  const id = (r.id === undefined ? null : (r.id as string | number));
  if (r.jsonrpc !== "2.0" || typeof r.method !== "string") {
    return err(id, ERR.INVALID_REQ, "Invalid request");
  }
  const method = r.method as RpcMethod;
  const isNotification = r.id === undefined;
  const params = (r.params ?? {}) as Record<string, unknown>;

  try {
    const result = dispatch(method, params);
    if (isNotification) {
      // notifications get no response object (handled by caller as 202)
      return { jsonrpc: "2.0", id: null, result };
    }
    return ok(id, result);
  } catch (e) {
    if (e instanceof ZodRpcError) {
      return err(id, e.code, e.message, e.data);
    }
    const message = e instanceof Error ? e.message : String(e);
    return err(id, ERR.INTERNAL, message);
  }
}

class ZodRpcError extends Error {
  constructor(
    message: string,
    public code: number = ERR.INVALID_PARAMS,
    public data?: unknown
  ) {
    super(message);
  }
}

function validate<O, I>(schema: z.ZodType<O, z.ZodTypeDef, I>, params: unknown): O {
  const parsed = schema.safeParse(params);
  if (!parsed.success) {
    throw new ZodRpcError(
      "Invalid params",
      ERR.INVALID_PARAMS,
      parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`)
    );
  }
  return parsed.data;
}

function dispatch(method: RpcMethod, params: Record<string, unknown>): unknown {
  switch (method) {
    case "agent.register": {
      const p = validate(S.agentRegister, params);
      const card: AgentCard = {
        ...p,
        status: "online",
        lastSeen: Date.now(),
      };
      repo.upsertAgent(card);
      sse.broadcast("agent.registered", { agent: card });
      maybeSystemReady();
      return { id: card.id, registered: true };
    }

    case "agent.heartbeat": {
      const p = validate(S.agentId, params);
      repo.setAgentStatus(p.id, "online");
      return { ok: true };
    }

    case "agent.list": {
      return { agents: repo.listAgents() };
    }

    case "agent.memory": {
      // Agent pushes a snapshot of its private memory (per conversation) for the dashboard.
      // Ephemeral inspection view — see repo/agent-memory.ts. Stored as-is, not validated
      // deeply: the shape is owned by the agent runtime and only rendered, never executed.
      const p = params as { id: string; conversations?: unknown[] };
      if (typeof p?.id !== "string") throw new ZodRpcError("id required", ERR.INVALID_PARAMS);
      const convs = Array.isArray(p.conversations) ? (p.conversations as any[]) : [];
      setAgentMemory(
        p.id,
        convs.map((c) => ({
          conversationId: String(c?.conversationId ?? ""),
          turns: Array.isArray(c?.turns) ? c.turns : [],
          updatedAt: Number(c?.updatedAt ?? Date.now()),
        }))
      );
      sse.broadcast("agent.memory", { id: p.id });
      return { ok: true };
    }

    case "agent.unregister": {
      const p = validate(S.agentId, params);
      repo.setAgentStatus(p.id, "offline");
      sse.broadcast("agent.offline", { id: p.id });
      return { ok: true };
    }

    case "conversation.start": {
      const p = validate(S.conversationStart, params);
      const now = Date.now();
      console.log(`[trace] conversation.start ENTER — agent=${p.agent} query="${p.query.slice(0, 50)}"`);
      const conv = repo.createConversation({
        id: conversationId(),
        title: p.title ?? p.query.slice(0, 60),
        initiator: p.from,
        participants: [p.from, p.agent],
        created: now,
        updated: now,
        status: "active",
      });
      const msg: Message = {
        id: msgId(),
        conversation_id: conv.id,
        from: p.from,
        to: p.agent,
        role: "user",
        kind: "query",
        content: p.query,
        timestamp: now,
      };
      repo.appendMessage(msg);
      console.log(`[trace] conversation.start SAVED — conv=${conv.id} msg=${msg.id}`);
      sse.broadcast("conversation.created", { conversation: conv });
      sse.broadcast("message", { message: msg });
      // wake the owning agent to process the query
      wakeFn?.(conv.id, p.agent, msg);
      console.log(`[trace] conversation.start WAKE called — returning conv id ${conv.id} immediately (agent runs async)`);
      return { conversation: conv, message: msg };
    }

    case "conversation.list": {
      const p = validate(S.conversationList, params);
      return { conversations: repo.listConversations(p.agent) };
    }

    case "conversation.get": {
      const p = validate(S.conversationGet, params);
      const c = repo.getConversation(p.id);
      if (!c) throw new ZodRpcError("Conversation not found", ERR.INVALID_PARAMS);
      return { conversation: c };
    }

    case "message.send": {
      const p = validate(S.messageSend, params);
      const msg: Message = {
        id: msgId(),
        conversation_id: p.conversation_id,
        from: p.from,
        to: p.to,
        role: p.role,
        kind: p.kind,
        method: p.method,
        content: p.content,
        tool_call_id: p.tool_call_id,
        task_id: p.task_id,
        timestamp: Date.now(),
      };
      repo.appendMessage(msg);
      sse.broadcast("message", { message: msg });
      // If directed at a known online agent, wake it to respond
      if (p.to && p.to !== "*" && p.to !== "user" && repo.getAgent(p.to)?.status === "online") {
        wakeFn?.(p.conversation_id, p.to, msg);
      }
      return { message: msg };
    }

    case "message.history": {
      const p = validate(S.messageHistory, params);
      return {
        messages: repo.messageHistory({
          conversationId: p.conversation_id,
          limit: p.limit,
          between: p.between,
        }),
      };
    }

    case "message.get": {
      const p = validate(S.messageGet, params);
      const m = repo.getMessage(p.id);
      if (!m) throw new ZodRpcError("Message not found", ERR.INVALID_PARAMS);
      return { message: m };
    }

    case "message.mark": {
      // Idempotently stamp deliveredAt/readAt on the ORIGINAL message, then emit a receipt
      // message (addressed recipient→sender) so the sender & dashboard see the lifecycle
      // (delivered → read), exactly like an email "opened" notification. The mark* methods
      // are latches: changed=false means it was already in that state, so we skip the
      // receipt (no duplicate "opened" notifications on re-wake/re-fetch).
      const p = validate(S.messageMark, params);
      const { message: stamped, changed } =
        p.state === "delivered"
          ? repo.markDelivered(p.id)
          : repo.markRead(p.id);
      if (p.emit && changed) {
        const receipt: Message = {
          id: msgId(),
          conversation_id: stamped.conversation_id,
          from: stamped.to, // recipient (the `to` of the original) is now the author
          to: stamped.from, // ...addressed back to the original sender
          role: "system",
          kind: p.state, // "delivered" | "read"
          tool_call_id: stamped.id, // link receipt → original message
          content: p.state === "read" ? "opened" : "delivered",
          timestamp: Date.now(),
        };
        repo.appendMessage(receipt);
        sse.broadcast("message", { message: receipt });
      }
      return { message: stamped };
    }

    case "tool.call": {
      const p = validate(S.toolCall, params);
      const tc: ToolCall = {
        id: toolCallId(),
        message_id: p.message_id,
        agent: p.agent,
        tool: p.tool,
        args: p.args,
        result: null,
        status: "ok",
        started: Date.now(),
      };
      repo.recordToolCall(tc);
      sse.broadcast("tool.called", { toolCall: tc });
      return { toolCall: tc };
    }

    case "task.create": {
      const p = validate(S.taskCreate, params);
      const now = Date.now();
      const task: Task = {
        id: taskId(),
        type: p.type,
        title: p.title,
        status: "pending",
        initiator: p.initiator,
        assignees: p.assignees,
        artifact: p.artifact,
        conversation_id: p.conversation_id,
        history: [{ at: now, status: "pending", by: p.initiator, note: "created" }],
        created: now,
        updated: now,
      };
      repo.createTask(task);
      sse.broadcast("task.created", { task });
      sse.broadcast("task.updated", { task });
      return { task };
    }

    case "task.get": {
      const p = validate(S.taskGet, params);
      const t = repo.getTask(p.id);
      if (!t) throw new ZodRpcError("Task not found", ERR.INVALID_PARAMS);
      return { task: t };
    }

    case "task.update": {
      const p = validate(S.taskUpdate, params);
      const t = repo.updateTask(p.id, {
        status: p.status as TaskStatus | undefined,
        by: p.by,
        note: p.note,
        artifactPatch: p.artifact_patch,
      });
      if (!t) throw new ZodRpcError("Task not found", ERR.INVALID_PARAMS);
      sse.broadcast("task.updated", { task: t });
      return { task: t };
    }

    case "task.list": {
      const p = validate(S.taskList, params);
      return { tasks: repo.listTasks(p) };
    }

    default:
      throw new ZodRpcError(`Method not found: ${method}`, ERR.METHOD_NOT_FOUND);
  }
}

// ── system.ready gating ──
// Tracks which agents are expected (set via setExpectedAgents) and broadcasts
// system.ready once per scenario when the full roster registers.
let expectedAgents = new Set<string>();
const readyEmitted = new Set<string>();

export function setExpectedAgents(ids: string[]): void {
  expectedAgents = new Set(ids);
}
function maybeSystemReady(): void {
  // Emit a single global system.ready once ALL expected agents are online.
  const key = "all";
  if (readyEmitted.has(key)) return;
  if (expectedAgents.size === 0) return;
  const online = repo.listAgents().filter((a) => a.status === "online");
  const allReady = [...expectedAgents].every(
    (id) => online.some((a) => a.id === id)
  );
  if (allReady) {
    readyEmitted.add(key);
    sse.broadcast("system.ready", { agents: [...expectedAgents] });
  }
}

/** Express handler for POST /rpc. */
export function rpcHttpHandler(req: Request, res: Response): void {
  const body = req.body;
  // batch
  if (Array.isArray(body)) {
    const out = body.map((b) => handleRpc(b)).filter((r) => r.id !== null || r.error);
    res.json(out);
    return;
  }
  const isNotification =
    typeof body === "object" && body !== null && body.id === undefined;
  const result = handleRpc(body);
  if (isNotification) {
    res.status(202).end();
    return;
  }
  res.json(result);
}
