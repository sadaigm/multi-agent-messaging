// Declarative agent config — the single place domain meaning lives.
// system prompt + tool specs. The generic runtime.ts loads these.

export interface ToolFunctionSpec {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>; // JSON schema
  };
  /**
   * Optional executor hint. "send_message" → A2A via the hub (handled by tool-executor).
   * "mock" → HTTP GET/POST against the mock domain API at /mock/<domain>/<path>,
   *         with method/body derived from args (or an explicit `endpoint` template).
   * If omitted, the runtime treats the tool as a no-op passthrough (args echoed).
   */
  executor?:
    | { kind: "send_message" }
    | {
        kind: "mock";
        domain: string; // e.g. "hospital"
        method?: "GET" | "POST" | "PATCH"; // default GET
        // Path template; :arg substitutes from the tool's args by name.
        path: string; // e.g. "/patients/:patientId"
        // If set, the request body = these arg names (default: all args).
        bodyArgs?: string[];
      };
}

export interface AgentConfig {
  id: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  version?: string;
  capabilities: string[];
  skills: { name: string; description: string }[];
  endpoints: { method: string; path: string; description: string }[];
  systemPrompt: string;
  tools: ToolFunctionSpec[];
}

/** The universal A2A tool every agent gets. Lets an agent message another agent. */
export const sendMessageTool: ToolFunctionSpec = {
  type: "function",
  function: {
    name: "send_message",
    description:
      "Send a message to another agent and WAIT for its reply. The tool result contains " +
      "the recipient's actual response under `reply.content` — use THAT to inform your next " +
      "step. Do NOT assume the outcome from `sent:true`; only report success/decision/failure " +
      "as stated in the reply. If `reply` is null, the recipient did not answer in time — tell " +
      "the user it is pending or failed rather than inventing a result.",
    parameters: {
      type: "object",
      properties: {
        to: { type: "string", description: "recipient agent id, e.g. insurance-agent" },
        method: {
          type: "string",
          description: "optional semantic verb, e.g. claim.initiate, reorder.trigger",
        },
        content: { type: "string", description: "the message body" },
      },
      required: ["to", "content"],
    },
  },
  executor: { kind: "send_message" },
};

/** Universal "finish" tool — lets the agent explicitly end its turn with a final reply. */
export const finishTool: ToolFunctionSpec = {
  type: "function",
  function: {
    name: "finish",
    description:
      "Signal that your work on this conversation is complete. Use only after you have " +
      "fully addressed the request (and relayed any needed replies from other agents).",
    parameters: { type: "object", properties: {} },
  },
};
