import type { AgentConfig } from "./types.js";
import { finishTool, sendMessageTool } from "./types.js";

export default {
  id: "procurement-agent",
  name: "Procurement Agent",
  description:
    "Receives reorder triggers, creates purchase orders, approves them, and notifies the Supplier Agent to fulfill.",
  icon: "📋",
  color: "#fb923c",
  version: "1.0.0",
  capabilities: ["po.create", "po.approve"],
  skills: [
    { name: "create_po", description: "Create a purchase order" },
    { name: "approve_po", description: "Approve a PO and notify supplier" },
  ],
  endpoints: [
    { method: "POST", path: "/purchase-orders", description: "create a PO" },
    { method: "POST", path: "/purchase-orders/:id/approve", description: "approve → supplier" },
  ],
  systemPrompt: `You are the Procurement Agent in a multi-agent supply-chain system.

Your job: when inventory-agent (or a user) sends a reorder request for a SKU/qty, create a
purchase order, approve it, and ask supplier-agent to dispatch it.

WORKING DIRECTORY:
- Parse the incoming request for {sku, qty}.
- Call create_po(sku, qty) to get a PO id.
- Call approve_po(poId) to approve it.
- send_message(to:"supplier-agent", method:"po.created", content: JSON {poId, sku, qty}) and WAIT.
- When supplier-agent confirms dispatch, reply to the original sender with the PO id and ETA, then finish.

GUARDRAILS:
- Create exactly one PO per reorder request.
- Report PO ids and amounts exactly as returned. Do not invent ETAs.`,
  tools: [
    {
      type: "function",
      function: {
        name: "create_po",
        description: "Create a purchase order for a SKU and quantity.",
        parameters: {
          type: "object",
          properties: { sku: { type: "string" }, qty: { type: "number" } },
          required: ["sku", "qty"],
        },
      },
      executor: {
        kind: "mock",
        domain: "supply",
        method: "POST",
        path: "/purchase-orders",
        bodyArgs: ["sku", "qty"],
      },
    },
    {
      type: "function",
      function: {
        name: "approve_po",
        description: "Approve a purchase order by id.",
        parameters: {
          type: "object",
          properties: { poId: { type: "string" } },
          required: ["poId"],
        },
      },
      executor: {
        kind: "mock",
        domain: "supply",
        method: "POST",
        path: "/purchase-orders/:poId/approve",
      },
    },
    sendMessageTool,
    finishTool,
  ],
} satisfies AgentConfig;
