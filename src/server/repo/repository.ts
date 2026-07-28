import type {
  AgentCard,
  Conversation,
  Message,
  Task,
  TaskStatus,
  ToolCall,
} from "../../types.js";

/**
 * Persistence boundary. Every hub/rpc access goes through this interface.
 * `MemoryRepository` runs now; a future `PrismaRepository` swaps in with no
 * other code changes (see A2A_IMPL_DESIGN.md §14).
 */
export interface Repository {
  // ── Agents ──
  upsertAgent(card: AgentCard): AgentCard;
  getAgent(id: string): AgentCard | undefined;
  listAgents(): AgentCard[];
  setAgentStatus(id: string, status: AgentCard["status"]): void;

  // ── Conversations ──
  createConversation(c: Conversation): Conversation;
  getConversation(id: string): Conversation | undefined;
  listConversations(agentId?: string): Conversation[];
  touchConversation(id: string): void;

  // ── Messages ──
  appendMessage(m: Message): Message;
  messageHistory(opts: {
    conversationId?: string;
    limit?: number;
    between?: [string, string];
  }): Message[];
  /** Stamp deliveredAt on a message. Returns the message + whether the stamp was newly set
   *  this call (false = already delivered, no-op). Idempotent latch. */
  markDelivered(messageId: string): { message: Message; changed: boolean };
  /** Stamp readAt on a message. Returns the message + whether the stamp was newly set
   *  this call (false = already read, no-op). Idempotent latch. */
  markRead(messageId: string): { message: Message; changed: boolean };
  /** Get a single message by id. */
  getMessage(messageId: string): Message | undefined;

  // ── Tasks ──
  createTask(t: Task): Task;
  getTask(id: string): Task | undefined;
  updateTask(
    id: string,
    patch: {
      status?: TaskStatus;
      by?: string;
      note?: string;
      artifactPatch?: unknown;
    }
  ): Task | undefined;
  listTasks(opts: { status?: TaskStatus; type?: string; initiator?: string }): Task[];

  // ── Tool calls ──
  recordToolCall(tc: ToolCall): ToolCall;
  finishToolCall(id: string, result: unknown, status: ToolCall["status"]): void;
}
