import { getConfig } from "./configs/index.js";
import type { ToolFunctionSpec } from "./configs/types.js";
import {
  loadLlmConfig,
  LlmMessage,
  LlmToolCall,
  LlmToolSpec,
  LlmUnreachable,
  streamChat,
} from "./llm-client.js";
import { rpcCall, subscribeEvents } from "./base-client.js";
import { executeTool } from "./tool-executor.js";

// Reply-shaped kinds that constitute a substantive, terminable answer (mirrors the old
// waitForReply REPLY_KINDS). A send_message is request–reply: the tool blocks until the
// recipient posts one of these back, addressed to us.
const REPLY_KINDS = new Set(["reply", "log"]);

/**
 * Pending send_message reply waiters, keyed by conversation id. ONE outstanding per
 * conversation is guaranteed by the runtime's single-threaded tool loop (inFlight prevents
 * re-entrancy), so a simple map suffices — no need to queue multiple waiters.
 *
 * This is the event-driven replacement for the old waitForReply poll loop: instead of
 * re-fetching message.history every 1.5s for 90s, the send_message tool parks a Promise
 * here and resolves the instant the recipient's reply arrives on the SSE stream we already
 * have open. Timeout is a single setTimeout — no polling.
 */
interface ReplyWaiter {
  resolve: (msg: { from: string; content: string; kind: string; timestamp: number }) => void;
  recipient: string; // the agent we're waiting to hear back from
  sentAt: number; // ignore anything posted at/before the send
  timer: NodeJS.Timeout;
}
const replyWaiters = new Map<string, ReplyWaiter>();

/**
 * ONE generic agent process.
 *
 * env: AGENT=<agent id>, HUB_URL=<http(s)://host:port>
 *
 * Lifecycle:
 *  1. Load its config, register its AgentCard with the hub.
 *  2. Subscribe to SSE for `message` events where to === <agent id> (a peer messaged us).
 *  3. Listen for IPC `run` messages from the hub (the hub forwards conversation.start).
 *  4. On either trigger, run the LLM agent loop: stream a completion, execute any tool
 *     calls (mock API or send_message), append tool results, repeat until the model
 *     produces a final reply or calls `finish`, or the tool-loop cap is hit.
 */

const AGENT_ID = process.env.AGENT;
const HUB_URL = process.env.HUB_URL ?? "http://localhost:8080";

if (!AGENT_ID) {
  console.error("[runtime] AGENT env required");
  process.exit(1);
}

const _config = getConfig(AGENT_ID);
if (!_config) {
  console.error(`[runtime] unknown agent: ${AGENT_ID}`);
  process.exit(1);
}
const config = _config;

const MAX_ITERS = Number(process.env.LLM_MAX_TOOL_ITERS ?? 8);

// Tools this agent may call, mapped by name.
const toolSpecs: Record<string, ToolFunctionSpec> = Object.fromEntries(
  config.tools.map((t) => [t.function.name, t])
);
const llmTools: LlmToolSpec[] = config.tools.map((t) => ({
  type: "function",
  function: { name: t.function.name, description: t.function.description, parameters: t.function.parameters },
}));

const llmCfg = loadLlmConfig();

// Active conversations this agent is currently processing (prevents re-entrant loops).
const inFlight = new Set<string>();

// The id of the last inbound message this agent acted on, per conversation. Guards against
// the hub re-delivering the same message id (idempotency) — we skip a wake for a trigger
// we've already handled. (The reply-volley itself is stopped by the `kind === "query"` rule
// in the SSE handler, not by this.)
const lastHandled = new Map<string, string>();

// PRIVATE AGENT MEMORY — keyed `agent||conversation`. This is the ONLY history an agent
// ever sees in its LLM context. The shared conversation transcript is a UI/audit concept
// and is NEVER fed to the model (it contains other agents' work, which produced orphaned
// tool_results that the API rejected — the hospital-works/insurance-fails bug).
//
// Everything this agent itself saw or did in a conversation lives here: the inbound query
// that woke it, its thinking, its tool calls + results, and its replies. On the next wake
// in the same conversation it continues from this full prior history, blind to how any
// other agent reached the question. In-process Map: survives across wakes, lost on restart.
//
// Each entry is a list of LLM-shaped turns (system/user/assistant/tool) we can feed back
// verbatim — so the agent's memory is exactly the valid, well-paired context it produced.
type MemTurn =
  | { role: "user"; content: string } // an inbound query addressed to me (what woke me)
  | { role: "assistant"; content: string | null; tool_calls?: LlmToolCall[] } // my reply / tool calls
  | { role: "tool"; tool_call_id: string; content: string }; // a tool result I got
const agentMemory = new Map<string, MemTurn[]>();

function memKey(conversationId: string): string {
  return `${config.id}||${conversationId}`;
}
function loadMemory(conversationId: string): MemTurn[] {
  return agentMemory.get(memKey(conversationId)) ?? [];
}
function saveMemory(conversationId: string, turns: MemTurn[]): void {
  agentMemory.set(memKey(conversationId), turns);
  // Push a snapshot to the hub so the /agents-data page can show what this agent
  // privately remembers per conversation. Best-effort — inspection only, never blocks.
  pushMemoryToHub().catch(() => {});
}

// Serialize the full agent memory (all conversations) for the dashboard. tool_calls carry
// functions with potentially large args; we keep them — the page renders them, and they ARE
// what the agent sees in context, so showing them is the point.
async function pushMemoryToHub(): Promise<void> {
  const byConv = new Map<string, MemTurn[]>();
  for (const [key, turns] of agentMemory) {
    const convId = key.split("||")[1];
    if (convId) byConv.set(convId, turns);
  }
  const conversations = [...byConv.entries()].map(([conversationId, turns]) => ({
    conversationId,
    turns,
    updatedAt: lastTurnTs(turns),
  }));
  await rpcCall(HUB_URL, "agent.memory", { id: config.id, conversations });
}

// Send a conversation message via the hub. Thin wrapper so all outbound sends go through
// one place (handy if we ever need to stamp/observe them uniformly).
async function sendMsg(params: Record<string, unknown>): Promise<unknown> {
  return rpcCall(HUB_URL, "message.send", params);
}

// Best-effort latest timestamp across a conversation's memory turns (tool results carry none;
// we approximate from the most recent). Fine for sort/display in the dashboard.
function lastTurnTs(_turns: MemTurn[]): number {
  return Date.now();
}

main().catch((e) => {
  console.error(`[${AGENT_ID}] fatal:`, e);
  process.exit(1);
});

async function main(): Promise<void> {
  // 1. Register.
  await rpcCall(HUB_URL, "agent.register", {
    id: config.id,
    name: config.name,
    description: config.description,
    icon: config.icon,
    color: config.color,
    version: config.version ?? "1.0.0",
    capabilities: config.capabilities,
    skills: config.skills,
    endpoints: config.endpoints,
  });
  console.log(`[${AGENT_ID}] registered (model=${llmCfg.model})`);

  // 2. Heartbeat every 20s.
  setInterval(() => {
    rpcCall(HUB_URL, "agent.heartbeat", { id: config.id }).catch(() => {});
  }, 20000);

  // 3. Subscribe to SSE: react when a message is directed at us.
  subscribeEvents(HUB_URL, (type, payload) => {
    if (type !== "message") return;
    const msg = payload?.message;
    if (!msg || msg.to !== config.id) return;
    // delivered/read receipts are STATUS FLAGS, not turns. They're addressed to us but carry
    // no request — waking on them would make each agent re-run whenever the peer marks
    // something read, creating an infinite ping-pong of re-replies. Ignore them entirely.
    if (msg.kind === "delivered" || msg.kind === "read") return;

    // Event-driven reply resolution for send_message. If we're blocked inside a tool loop
    // waiting on this conversation's recipient to answer, and THIS message is exactly that
    // answer (from the awaited recipient, reply-shaped, newer than our send), resolve the
    // waiter — and do NOT runConversation (we're already mid-turn; inFlight would reject it
    // anyway). This is the no-polling path: the reply arrives here on the stream we own.
    const waiter = replyWaiters.get(msg.conversation_id);
    if (
      waiter &&
      msg.from === waiter.recipient &&
      msg.timestamp > waiter.sentAt &&
      REPLY_KINDS.has(msg.kind)
    ) {
      clearTimeout(waiter.timer);
      replyWaiters.delete(msg.conversation_id);
      waiter.resolve({ from: msg.from, content: msg.content, kind: msg.kind, timestamp: msg.timestamp });
      return;
    }

    // Otherwise this is a genuine inbound message. Only a `query` (someone ASKING us
    // something) starts a turn. A `reply` reaching here is an answer with no outstanding
    // request to consume it — i.e. an unsolicited wrap-up. Starting a turn on it would make
    // the two agents reply to each other's replies forever (each reply is a fresh id and
    // strictly newer, so no timestamp/id guard can stop the volley). So: query → wake;
    // anything else → ignore. (Requests a peer asks us are emitted as `query` by send_message.)
    if (msg.kind !== "query") return;
    runConversation(msg.conversation_id, msg).catch((e) =>
      console.error(`[${AGENT_ID}] conversation error:`, e)
    );
  });

  // 4. IPC: hub forwards a conversation.start to the owning agent.
  process.on("message", (msg: any) => {
    if (msg?.type === "run" && msg.conversationId) {
      runConversation(msg.conversationId, msg.triggerMessage).catch((e) =>
        console.error(`[${AGENT_ID}] conversation error:`, e)
      );
    }
    if (msg?.type === "shutdown") {
      console.log(`[${AGENT_ID}] shutting down`);
      process.exit(0);
    }
  });

  // Direct signal traps so SIGINT/SIGTERM from the hub exit promptly even mid-fetch.
  const die = (sig: string) => {
    console.log(`[${AGENT_ID}] received ${sig}, exiting`);
    process.exit(0);
  };
  process.on("SIGINT", () => die("SIGINT"));
  process.on("SIGTERM", () => die("SIGTERM"));

  console.log(`[${AGENT_ID}] ready — listening for messages`);
}

/**
 * Event-driven send_message reply waiter. Parks a Promise in `replyWaiters` that the SSE
 * handler resolves the moment the recipient's reply arrives on our open stream. A single
 * setTimeout enforces the deadline — NO polling of message.history. Replaces the old
 * waitForReply loop. Returns null on timeout (caller tells the user it's pending/failed).
 *
 * Only one waiter per conversation can be outstanding at a time (guaranteed by the
 * single-threaded tool loop), so registering a new one clears any stale timer first.
 */
async function awaitReply(
  conversationId: string,
  recipient: string,
  sentAt: number,
  timeoutMs: number
): Promise<{ from: string; content: string; kind: string; timestamp: number } | null> {
  // Clear any stale waiter (defensive — the tool loop is single-threaded, so this is a no-op
  // in practice, but it guarantees we never leak a dangling timer).
  const prev = replyWaiters.get(conversationId);
  if (prev) {
    clearTimeout(prev.timer);
    replyWaiters.delete(conversationId);
  }

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      // Deadline passed with no matching event on the stream — NOT "no answer yet", this is
      // a hard timeout. The caller surfaces this as pending/failed rather than inventing a
      // result (the old poll loop had identical semantics here, just arrived at them by
      // spinning).
      if (replyWaiters.get(conversationId)) {
        replyWaiters.delete(conversationId);
        resolve(null);
      }
    }, timeoutMs);

    replyWaiters.set(conversationId, {
      resolve: (msg) => resolve(msg),
      recipient,
      sentAt,
      timer,
    });
  });
}

async function runConversation(conversationId: string, trigger?: any): Promise<void> {
  if (inFlight.has(conversationId)) return; // already processing
  // Skip a wake for a message we've ALREADY handled — otherwise each agent re-reads the
  // finished exchange from memory and replies again, waking the peer, forever. The hub may
  // re-deliver a message (e.g. a peer re-marking it read) or an agent may legitimately get
  // the same inbound twice; either way we must not re-act on an already-handled trigger.
  if (trigger?.id && lastHandled.get(conversationId) === trigger.id) {
    return;
  }
  if (trigger?.id) lastHandled.set(conversationId, trigger.id);
  inFlight.add(conversationId);
  console.log(`[trace] [${AGENT_ID}] runConversation ENTER — conv=${conversationId}`);
  try {
    // DELIVERED receipt: the message that woke us has now been received by this agent.
    // (Auto, no LLM cooperation — the wake itself is the proof of delivery. Idempotent.)
    if (trigger?.id) {
      await rpcCall(HUB_URL, "message.mark", {
        id: trigger.id,
        by: config.id,
        state: "delivered",
      }).catch(() => {});
    }

    // Fetch conversation history ONLY to mark read receipts — a side effect, NOT context.
    // The agent's brain never sees this transcript (see agentMemory + context build below).
    const result = (await rpcCall(HUB_URL, "message.history", {
      conversation_id: conversationId,
      limit: 40,
    })) as { messages: any[] };
    console.log(`[trace] [${AGENT_ID}] history fetched (${result.messages.length} msgs) for read-receipts only`);

    // READ receipts: pulling these messages into our turn means we've "opened" every
    // inbound message addressed to us that isn't already read. Auto — no LLM cooperation.
    // (Only messages directed AT this agent; a→a self-artifacts and broadcasts to "*" are
    // not things we "received" from a peer, so they don't earn a read receipt.)
    for (const m of result.messages) {
      if (m.to === config.id && m.from !== config.id && m.readAt === undefined) {
        await rpcCall(HUB_URL, "message.mark", {
          id: m.id,
          by: config.id,
          state: "read",
        }).catch(() => {});
      }
    }

    // AGENT BRAIN CONTEXT = system + this agent's PRIVATE MEMORY for the conversation + the
    // trigger that woke it. NOT the transcript. The conversation is a UI/audit concept only;
    // feeding it to the model put OTHER agents' tool_results in our context with no preceding
    // assistant.tool_calls (orphaned-tool sequence the API rejects) — the responding agent
    // (insurance) got a malformed context and returned stop+nothing, while the initiator
    // (hospital) worked because its history was clean. Memory is built only from what THIS
    // agent itself saw/did, so it's always well-paired and valid.
    const memory = loadMemory(conversationId);
    const messages: LlmMessage[] = [{ role: "system", content: config.systemPrompt }];
    for (const t of memory) messages.push(t as LlmMessage);
    // The trigger is the inbound query that woke us → a user turn (with its method verb).
    if (trigger) {
      const labeled = trigger.method ? `[${trigger.method}] ${trigger.content}` : `${trigger.content}`;
      messages.push({ role: "user", content: labeled });
      memory.push({ role: "user", content: labeled }); // remember what we were asked
    }
    console.log(`[trace] [${AGENT_ID}] context = system + ${memory.length} memory turn(s) — calling LLM`);

    // Agent loop.
    for (let iter = 0; iter < MAX_ITERS; iter++) {
      let streamed = "";
      let completion;
      try {
        completion = await streamChat(llmCfg, messages, llmTools, (delta) => {
          streamed += delta;
        });
      } catch (e) {
        if (e instanceof LlmUnreachable) {
          await sendMsg({
            conversation_id: conversationId,
            from: config.id,
            to: trigger?.from ?? "user",
            role: "assistant",
            kind: "log",
            content: `[${config.id}] LLM endpoint unreachable: ${e.message}. Configure LLM_BASE_URL / LLM_MODEL and retry.`,
          });
          return;
        }
        throw e;
      }

      const { message, finish_reason } = completion;
      const toolCalls = message.tool_calls ?? [];

      // Persist in TRUE chronological order: the model reasons (thinking) BEFORE it
      // produces content or tool calls. So thinking goes first — it must not appear
      // after the action it led to. (Excluded from LLM context on rebuild — see guard.)
      if (message.reasoning && message.reasoning.trim()) {
        await sendMsg({
          conversation_id: conversationId,
          from: config.id,
          to: config.id,
          role: "assistant",
          kind: "thinking",
          content: message.reasoning,
        });
      }

      // No tool calls → this content is the agent's final reply. Persist it now so the
      // stored order is: thinking → (final) reply. (When there ARE tool calls, content
      // is usually empty; any prose would be mid-turn narration that shouldn't preempt
      // the tools below, so we skip it here and let the tool loop run.)
      if (!toolCalls.length && message.content && message.content.trim()) {
        await sendMsg({
          conversation_id: conversationId,
          from: config.id,
          to: trigger?.from ?? "user",
          role: "assistant",
          kind: "reply",
          content: message.content,
        });
        // Remember our own reply.
        memory.push({ role: "assistant", content: message.content });
      }

      // No tool calls + no finish → treat as a final reply.
      if (!toolCalls.length) {
        saveMemory(conversationId, memory);
        console.log(`[${AGENT_ID}] turn done (finish_reason=${finish_reason})`);
        return;
      }

      // Append the assistant message WITH tool_calls so the model sees them next turn.
      messages.push({
        role: "assistant",
        content: message.content,
        tool_calls: toolCalls,
      });
      // Remember what we did: this assistant turn (its tool calls) is part of our private
      // memory for the conversation, available on the next wake.
      memory.push({
        role: "assistant",
        content: message.content,
        tool_calls: toolCalls,
      });

      // Execute each tool call.
      let finished = false;
      for (const tc of toolCalls) {
        const spec = toolSpecs[tc.function.name];
        if (!spec) {
          messages.push({
            role: "tool",
            tool_call_id: tc.id,
            content: JSON.stringify({ error: `unknown tool: ${tc.function.name}` }),
          });
          continue;
        }

        let args: Record<string, unknown> = {};
        try {
          args = JSON.parse(tc.function.arguments || "{}");
        } catch {
          args = {};
        }

        // Persist the tool-CALL as a conversation message (tool + args) so the audit
        // trail shows the decision step in order, before the result below. (The real
        // tool_calls fed to the model are reconstructed in-memory, not from this message.)
        await sendMsg({
          conversation_id: conversationId,
          from: config.id,
          to: config.id,
          role: "assistant",
          kind: "tool_call",
          tool_call_id: tc.id,
          content: JSON.stringify({ tool: tc.function.name, args }),
        });

        // Record the tool call with the hub (broadcasts tool.called).
        const recorded = (await rpcCall(HUB_URL, "tool.call", {
          message_id: "",
          agent: config.id,
          tool: tc.function.name,
          args,
        })) as { toolCall: { id: string } };

        const exec = await executeTool(
          spec,
          { id: recorded.toolCall.id, args },
          {
            hubUrl: HUB_URL,
            agentId: config.id,
            conversationId,
            // The agent whose message woke this turn — so send_message can tell an ANSWER
            // (to === replyTo → kind:"reply") from a fresh REQUEST (kind:"query"). Only set
            // for peer senders, not "user" (a reply to the user is the final user-facing
            // answer, posted by runConversation itself, not via send_message).
            replyTo:
              trigger?.from && trigger.from !== "user" ? trigger.from : undefined,
            // Backed by our open SSE stream — no polling. See awaitReply above.
            awaitReply: (recipient, sentAt, timeoutMs) =>
              awaitReply(conversationId, recipient, sentAt, timeoutMs),
          }
        );

        await sendMsg({
          conversation_id: conversationId,
          from: config.id,
          to: config.id,
          role: "tool",
          kind: "tool_result",
          content: JSON.stringify(exec.result),
          tool_call_id: tc.id,
        });

        messages.push({
          role: "tool",
          tool_call_id: tc.id,
          content: JSON.stringify(exec.result),
        });
        // Remember the tool result we got — paired with the assistant tool_calls above, so
        // our memory stays a valid (assistant.tool_calls → tool.result) sequence.
        memory.push({
          role: "tool",
          tool_call_id: tc.id,
          content: JSON.stringify(exec.result),
        });

        if (tc.function.name === "finish") finished = true;
      }

      // Persist everything we did this turn to memory so the next wake continues from it.
      saveMemory(conversationId, memory);

      if (finished) {
        console.log(`[${AGENT_ID}] turn finished (finish tool)`);
        return;
      }
    }

    // Hit the iteration cap — post a final note.
    await sendMsg({
      conversation_id: conversationId,
      from: config.id,
      to: trigger?.from ?? "user",
      role: "assistant",
      kind: "log",
      content: `[${config.id}] reached max tool iterations (${MAX_ITERS}); stopping.`,
    });
    console.warn(`[${AGENT_ID}] hit max iterations on ${conversationId}`);
  } finally {
    inFlight.delete(conversationId);
  }
}
