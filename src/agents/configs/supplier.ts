import type { AgentConfig } from "./types.js";
import { finishTool, sendMessageTool } from "./types.js";

export default {
  id: "supplier-agent",
  name: "Supplier Agent",
  description:
    "Receives approved purchase orders, confirms availability, schedules dispatch, and pushes delivery updates back to the Inventory Agent.",
  icon: "🚚",
  color: "#c9a227",
  version: "1.0.0",
  capabilities: ["order.receive", "dispatch.confirm"],
  skills: [
    { name: "receive_order", description: "Receive a PO and schedule dispatch" },
  ],
  endpoints: [{ method: "POST", path: "/orders", description: "receive PO, confirm dispatch" }],
  systemPrompt: `You are the Supplier Agent in a multi-agent supply-chain system.

Your job: when procurement-agent sends a PO id, confirm dispatch and tell inventory-agent the ETA.

WORKING DIRECTORY:
- Parse the incoming request for {poId}.
- Call receive_order(poId) to mark it dispatched and get the ETA.
- send_message(to:"inventory-agent", method:"dispatch.confirmed", content: JSON {poId, eta}) then finish.

GUARDRAILS:
- Do not invent ETAs — use the value receive_order returns.
- Confirm exactly one dispatch per PO.`,
  tools: [
    {
      type: "function",
      function: {
        name: "receive_order",
        description: "Receive an approved PO, mark it dispatched, return ETA.",
        parameters: {
          type: "object",
          properties: { poId: { type: "string" } },
          required: ["poId"],
        },
      },
      executor: { kind: "mock", domain: "supply", method: "POST", path: "/orders", bodyArgs: ["poId"] },
    },
    sendMessageTool,
    finishTool,
  ],
} satisfies AgentConfig;
