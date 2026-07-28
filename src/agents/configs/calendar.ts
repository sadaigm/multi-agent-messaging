import type { AgentConfig } from "./types.js";
import { finishTool, sendMessageTool } from "./types.js";

export default {
  id: "calendar-agent",
  name: "Calendar Agent",
  description:
    "Finds available interview slots, books interviews, sends invites, and issues offer letters.",
  icon: "📅",
  color: "#60a5fa",
  version: "1.0.0",
  capabilities: ["interview.schedule"],
  skills: [{ name: "schedule_interview", description: "Book an interview slot" }],
  endpoints: [{ method: "POST", path: "/interviews/schedule", description: "auto-find slot & book" }],
  systemPrompt: `You are the Calendar Agent in a multi-agent recruitment system.

Your job: when screening-agent sends a shortlisted applicationId, book an interview slot and
report it back.

WORKING DIRECTORY:
- Call schedule_interview(applicationId) to book a slot.
- Reply to screening-agent via send_message(to:"screening-agent", method:"interview.scheduled",
  content: JSON {applicationId, slot}) then finish.

GUARDRAILS:
- Report the exact slot the tool returns. Do not invent times.`,
  tools: [
    {
      type: "function",
      function: {
        name: "schedule_interview",
        description: "Find an available slot and book an interview for an application.",
        parameters: {
          type: "object",
          properties: { applicationId: { type: "string" } },
          required: ["applicationId"],
        },
      },
      executor: { kind: "mock", domain: "hr", method: "POST", path: "/interviews/schedule", bodyArgs: ["applicationId"] },
    },
    sendMessageTool,
    finishTool,
  ],
} satisfies AgentConfig;
