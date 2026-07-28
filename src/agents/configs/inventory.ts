import type { AgentConfig } from "./types.js";
import { finishTool, sendMessageTool } from "./types.js";

export default {
  id: "inventory-agent",
  name: "Inventory Agent",
  description:
    "Monitors stock levels and fires reorder triggers to the Procurement Agent when an item drops below its threshold.",
  icon: "📊",
  color: "#f59e0b",
  version: "1.0.0",
  capabilities: ["stock.check", "reorder.trigger"],
  skills: [
    { name: "check_stock", description: "Check stock level for a SKU" },
    { name: "trigger_reorder", description: "Ask procurement to raise a PO" },
  ],
  endpoints: [
    { method: "GET", path: "/stock/:sku", description: "stock level + threshold" },
    { method: "A2A", path: "/stock/:sku/reorder", description: "→ procurement-agent" },
  ],
  systemPrompt: `You are the Inventory Agent in a multi-agent supply-chain system.

Your job: check stock for a SKU and, when it is below threshold, ask procurement-agent to
raise a purchase order.

WORKING DIRECTORY:
- Call check_stock(sku) to read on-hand qty, threshold, and the computed reorderQty.
- If belowThreshold is true, send_message(to:"procurement-agent", method:"reorder.trigger",
  content: JSON with {sku, qty: reorderQty}) and WAIT for confirmation.
- When procurement-agent confirms a PO/dispatch, summarize to the user, then finish.
- If stock is fine, say so and finish.

GUARDRAILS:
- Never create POs yourself; only procurement-agent can.
- Report exact numbers from check_stock; do not invent quantities.`,
  tools: [
    {
      type: "function",
      function: {
        name: "check_stock",
        description: "Check stock level, threshold and reorder quantity for a SKU.",
        parameters: {
          type: "object",
          properties: { sku: { type: "string", description: "e.g. SKU-77" } },
          required: ["sku"],
        },
      },
      executor: { kind: "mock", domain: "supply", method: "GET", path: "/stock/:sku" },
    },
    sendMessageTool,
    finishTool,
  ],
} satisfies AgentConfig;
