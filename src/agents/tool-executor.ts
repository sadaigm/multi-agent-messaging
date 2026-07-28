import type { ToolFunctionSpec } from "./configs/types.js";
import { mockCall, rpcCall, waitForReply as legacyPollReply } from "./base-client.js";

export interface ToolExecContext {
  hubUrl: string;
  agentId: string;
  conversationId: string;
  // The agent whose inbound message triggered THIS turn (the one we're replying to), or
  // undefined if the turn was started by the user / has no peer sender. Lets send_message
  // distinguish an ANSWER (to === replyTo → kind:"reply", consumed by the peer's waiter)
  // from a fresh REQUEST (kind:"query", starts a turn on the recipient).
  replyTo?: string;
  // Event-driven reply resolution for send_message: blocks until the recipient's reply
  // arrives on the agent's SSE stream (or the deadline passes), WITHOUT polling. Provided
  // by the runtime, which owns the stream. Returns null on timeout.
  awaitReply?: (
    recipient: string,
    sentAt: number,
    timeoutMs: number
  ) => Promise<{ from: string; content: string; kind: string; timestamp: number } | null>;
}

export interface ToolExecResult {
  toolCallId: string;
  toolName: string;
  ok: boolean;
  result: unknown;
}

/**
 * Execute a single LLM tool call for an agent, against the hub.
 * - executor.kind === "send_message" → A2A: posts a message via message.send (wakes recipient).
 * - executor.kind === "mock"         → HTTP call to /mock/<domain>/<path> (path templated from args).
 * - no executor                      → echo args (passthrough/no-op).
 */
export async function executeTool(
  spec: ToolFunctionSpec,
  call: { id: string; args: Record<string, unknown> },
  ctx: ToolExecContext
): Promise<ToolExecResult> {
  const name = spec.function.name;
  const executor = spec.executor;

  try {
    if (executor?.kind === "send_message") {
      const to = String(call.args.to ?? "");
      const content = String(call.args.content ?? "");
      const method = call.args.method ? String(call.args.method) : undefined;
      // Reply deadline: how long we block on the recipient's answer before declaring it
      // pending/failed. Must comfortably exceed a slow reasoning model's full turn (qwen3:4b
      // thinking turns can run 2–3 minutes across multiple tool calls). 90s was too short —
      // the recipient's reply arrived ~80s after the deadline and was lost. Bump to 300s;
      // env-overridable.
      const timeoutMs = Number(process.env.SEND_REPLY_TIMEOUT_MS ?? 300000);
      if (!to) {
        return fail(call.id, name, "send_message requires 'to'");
      }
      const sentAt = Date.now();
      // Is this send an ANSWER to the message that woke this turn, or a fresh REQUEST to a
      // peer? An answer goes back to the turn's triggering sender; a request goes elsewhere.
      // - ANSWER  (to === replyTo): emit kind:"reply". It is consumed by the recipient's
      //   outstanding awaitReply waiter (which matches reply-shaped kinds). It must NOT start
      //   a new turn on the recipient — the recipient is blocked inside its own tool loop
      //   waiting on exactly this reply, and waking it again would re-enter inFlight.
      // - REQUEST (to !== replyTo): emit kind:"query". A new question for that agent; the
      //   recipient's wake handler starts a turn to handle it.
      // This distinction is what makes request–reply work: previously EVERY send was "query",
      // so an answer could never satisfy the sender's waiter (it only matches reply/log),
      // and — if the recipient had no outstanding waiter — it started a spurious extra turn,
      // stalling both agents (each waiting 90s for a reply to its reply).
      const isReply = !!ctx.replyTo && to === ctx.replyTo;
      await rpcCall(ctx.hubUrl, "message.send", {
        conversation_id: ctx.conversationId,
        from: ctx.agentId,
        to,
        method,
        content,
        role: "assistant",
        kind: isReply ? "reply" : "query",
      });
      // Request–reply: block until the recipient answers, and return its REAL reply
      // (or a clear error/timeout) so the sender reasons over the actual outcome
      // instead of assuming success from a delivery confirmation.
      //
      // Event-driven by default: the runtime parks a waiter on its open SSE stream and
      // resolves the instant the reply arrives — no message.history polling. Falls back to
      // the poll loop only when invoked without a runtime context (e.g. tests).
      const reply = ctx.awaitReply
        ? await ctx.awaitReply(to, sentAt, timeoutMs)
        : await legacyPollReply(ctx.hubUrl, ctx.conversationId, to, sentAt, timeoutMs, ctx.agentId);
      if (!reply) {
        return ok(call.id, name, {
          sent: true,
          to,
          method,
          reply: null,
          note: `No reply from ${to} within ${timeoutMs / 1000}s. Do NOT assume the outcome — tell the user it is pending or failed.`,
        });
      }
      return ok(call.id, name, {
        sent: true,
        to,
        method,
        reply: { from: reply.from, kind: reply.kind, content: reply.content },
      });
    }

    if (executor?.kind === "mock") {
      const { path: resultPath, missing } = templatePath(executor.path, call.args);
      if (missing.length) {
        return fail(call.id, name, `missing path params: ${missing.join(", ")}`);
      }
      const method = executor.method ?? "GET";
      let body: unknown = undefined;
      if ((method === "POST" || method === "PATCH") && executor.bodyArgs) {
        const b: Record<string, unknown> = {};
        for (const k of executor.bodyArgs) if (call.args[k] !== undefined) b[k] = call.args[k];
        body = b;
      } else if (method === "POST" || method === "PATCH") {
        body = call.args;
      }
      const data = await mockCall(ctx.hubUrl, executor.domain, resultPath, method, body);
      return ok(call.id, name, data);
    }

    // passthrough
    return ok(call.id, name, { args: call.args });
  } catch (e) {
    return fail(call.id, name, e instanceof Error ? e.message : String(e));
  }
}

function templatePath(
  tpl: string,
  args: Record<string, unknown>
): { path: string; missing: string[] } {
  const missing: string[] = [];
  const out = tpl.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, (_, key: string) => {
    const v = args[key];
    if (v === undefined || v === null) {
      missing.push(key);
      return `:${key}`;
    }
    return encodeURIComponent(String(v));
  });
  return { path: out, missing };
}

function ok(id: string, name: string, result: unknown): ToolExecResult {
  return { toolCallId: id, toolName: name, ok: true, result };
}
function fail(id: string, name: string, message: string): ToolExecResult {
  return { toolCallId: id, toolName: name, ok: false, result: { error: message } };
}
