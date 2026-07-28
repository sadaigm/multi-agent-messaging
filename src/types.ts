// Domain-blind data models. The hub/repository touch ONLY these fields.
// `method`, tool args, and mock payloads are opaque — never parsed by the hub.

export type AgentStatus = "online" | "offline";
export type MsgRole = "user" | "assistant" | "system" | "tool";
export type MsgKind =
  | "query"
  | "reply"
  | "tool_call"
  | "tool_result"
  | "event"
  | "log"
  | "thinking"
  | "delivered" // receipt: recipient agent was woken by this message (it arrived)
  | "read"; // receipt: recipient pulled this message into its LLM turn (it was opened)
export type TaskStatus =
  | "pending"
  | "in_progress"
  | "review"
  | "approved"
  | "rejected"
  | "done";
export type ConversationStatus = "active" | "done";
export type ToolStatus = "ok" | "error";

export interface SkillDef {
  name: string;
  description: string;
}

export interface EndpointDef {
  method: string;
  path: string;
  description: string;
}

export interface AgentCard {
  id: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  version: string;
  capabilities: string[];
  skills: SkillDef[];
  endpoints: EndpointDef[];
  status: AgentStatus;
  lastSeen: number;
}

export interface Conversation {
  id: string; // CNV-<u8>
  title: string;
  initiator: string; // agent id, or "user"
  participants: string[];
  created: number;
  updated: number;
  status: ConversationStatus;
}

export interface Message {
  id: string; // MSG-<u8>
  conversation_id: string;
  from: string; // agent id, or "user"
  to: string; // agent id, or "*"
  role: MsgRole;
  kind: MsgKind;
  method?: string; // A2A verb, e.g. "claim.initiate" — opaque to hub
  content: string; // NL text, or JSON string for tool messages
  tool_call_id?: string; // links tool_result → tool_call
  task_id?: string;
  // Read-receipt timestamps, populated on the ORIGINAL addressed message (a→b).
  // When b receives/opens it, the runtime also emits `delivered`/`read` receipt
  // messages (kind above) addressed b→a; these fields are the queryable mirror.
  deliveredAt?: number; // when the recipient was woken by this message
  readAt?: number; // when the recipient pulled this into its LLM turn
  timestamp: number;
}

export interface TaskHistoryEntry {
  at: number;
  status: TaskStatus;
  by: string;
  note: string;
}

export interface Task {
  id: string; // TSK-<u8>
  type: string;
  title: string;
  status: TaskStatus;
  initiator: string;
  assignees: string[];
  artifact: unknown;
  conversation_id?: string;
  history: TaskHistoryEntry[];
  created: number;
  updated: number;
}

export interface ToolCall {
  id: string; // TC-<u8>
  message_id: string;
  agent: string;
  tool: string;
  args: unknown;
  result: unknown;
  status: ToolStatus;
  started: number;
  finished?: number;
}
