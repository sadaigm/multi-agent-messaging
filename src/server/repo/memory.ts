import type {
  AgentCard,
  Conversation,
  Message,
  Task,
  TaskStatus,
  ToolCall,
} from "../../types.js";
import type { Repository } from "./repository.js";

/** In-memory Repository. The only state in the system (MVP). Maps keyed by id. */
export class MemoryRepository implements Repository {
  private agents = new Map<string, AgentCard>();
  private conversations = new Map<string, Conversation>();
  private messages: Message[] = []; // append-only log
  private tasks = new Map<string, Task>();
  private toolCalls = new Map<string, ToolCall>();

  // ── Agents ──
  upsertAgent(card: AgentCard): AgentCard {
    this.agents.set(card.id, { ...card, lastSeen: Date.now() });
    return this.agents.get(card.id)!;
  }
  getAgent(id: string): AgentCard | undefined {
    return this.agents.get(id);
  }
  listAgents(): AgentCard[] {
    return [...this.agents.values()];
  }
  setAgentStatus(id: string, status: AgentCard["status"]): void {
    const a = this.agents.get(id);
    if (a) {
      a.status = status;
      a.lastSeen = Date.now();
    }
  }

  // ── Conversations ──
  createConversation(c: Conversation): Conversation {
    this.conversations.set(c.id, c);
    return c;
  }
  getConversation(id: string): Conversation | undefined {
    return this.conversations.get(id);
  }
  listConversations(agentId?: string): Conversation[] {
    const all = [...this.conversations.values()].sort((a, b) => b.updated - a.updated);
    if (!agentId) return all;
    return all.filter(
      (c) => c.initiator === agentId || c.participants.includes(agentId)
    );
  }
  touchConversation(id: string): void {
    const c = this.conversations.get(id);
    if (c) c.updated = Date.now();
  }

  // ── Messages ──
  appendMessage(m: Message): Message {
    this.messages.push(m);
    this.touchConversation(m.conversation_id);
    return m;
  }
  getMessage(messageId: string): Message | undefined {
    return this.messages.find((m) => m.id === messageId);
  }
  // Idempotent latches: a delivered/read stamp is one-way. Re-waking or re-fetching the
  // same message must not move the timestamp (it would lie about when first seen). Returns
  // changed=false when the stamp already existed, so callers can skip emitting a duplicate
  // receipt.
  markDelivered(messageId: string): { message: Message; changed: boolean } {
    const m = this.getMessage(messageId);
    if (!m) throw new Error(`message not found: ${messageId}`);
    const changed = m.deliveredAt === undefined;
    if (changed) m.deliveredAt = Date.now();
    return { message: m, changed };
  }
  markRead(messageId: string): { message: Message; changed: boolean } {
    const m = this.getMessage(messageId);
    if (!m) throw new Error(`message not found: ${messageId}`);
    const changed = m.readAt === undefined;
    if (changed) m.readAt = Date.now();
    return { message: m, changed };
  }
  messageHistory(opts: {
    conversationId?: string;
    limit?: number;
    between?: [string, string];
  }): Message[] {
    let out = this.messages;
    if (opts.conversationId) {
      out = out.filter((m) => m.conversation_id === opts.conversationId);
    }
    if (opts.between) {
      const [a, b] = opts.between;
      out = out.filter(
        (m) =>
          (m.from === a && m.to === b) || (m.from === b && m.to === a)
      );
    }
    out = [...out].sort((x, y) => x.timestamp - y.timestamp);
    if (opts.limit) out = out.slice(-opts.limit);
    return out;
  }

  // ── Tasks ──
  createTask(t: Task): Task {
    this.tasks.set(t.id, t);
    return t;
  }
  getTask(id: string): Task | undefined {
    return this.tasks.get(id);
  }
  updateTask(
    id: string,
    patch: {
      status?: TaskStatus;
      by?: string;
      note?: string;
      artifactPatch?: unknown;
    }
  ): Task | undefined {
    const t = this.tasks.get(id);
    if (!t) return undefined;
    if (patch.status) t.status = patch.status;
    if (patch.artifactPatch !== undefined) {
      t.artifact =
        typeof t.artifact === "object" && t.artifact !== null && typeof patch.artifactPatch === "object" && patch.artifactPatch !== null
          ? { ...(t.artifact as Record<string, unknown>), ...(patch.artifactPatch as Record<string, unknown>) }
          : patch.artifactPatch;
    }
    if (patch.by || patch.status || patch.note) {
      t.history.push({
        at: Date.now(),
        status: patch.status ?? t.status,
        by: patch.by ?? "",
        note: patch.note ?? "",
      });
    }
    t.updated = Date.now();
    return t;
  }
  listTasks(opts: { status?: TaskStatus; type?: string; initiator?: string }): Task[] {
    return [...this.tasks.values()].filter(
      (t) =>
        (!opts.status || t.status === opts.status) &&
        (!opts.type || t.type === opts.type) &&
        (!opts.initiator || t.initiator === opts.initiator)
    );
  }

  // ── Tool calls ──
  recordToolCall(tc: ToolCall): ToolCall {
    this.toolCalls.set(tc.id, tc);
    return tc;
  }
  finishToolCall(id: string, result: unknown, status: ToolCall["status"]): void {
    const tc = this.toolCalls.get(id);
    if (tc) {
      tc.result = result;
      tc.status = status;
      tc.finished = Date.now();
    }
  }
}

/** Singleton repo used across the hub. */
export const repo = new MemoryRepository();
