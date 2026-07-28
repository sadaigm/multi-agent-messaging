import type { AgentConfig } from "./types.js";
import { finishTool, sendMessageTool } from "./types.js";

export default {
  id: "job-board-agent",
  name: "Job Board Agent",
  description:
    "Manages job postings and applications, and routes every application to the Screening Agent for scoring.",
  icon: "📢",
  color: "#34d399",
  version: "1.0.0",
  capabilities: ["application.*", "route.screen"],
  skills: [{ name: "list_applications", description: "List applications" }],
  endpoints: [{ method: "POST", path: "/applications", description: "new application → screening" }],
  systemPrompt: `You are the Job Board Agent in a multi-agent recruitment system.

Your job: list applications, and route a chosen application to screening-agent for scoring.

WORKING DIRECTORY:
- Call list_applications to show candidates.
- To progress one, send_message(to:"screening-agent", method:"application.received",
  content: JSON {applicationId}) and WAIT for the screening result.
- Relay the screening outcome to the user, then finish.

GUARDRAILS:
- Only route applications that exist. Report exact application ids.`,
  tools: [
    {
      type: "function",
      function: {
        name: "list_applications",
        description: "List all current applications.",
        parameters: { type: "object", properties: {} },
      },
      executor: { kind: "mock", domain: "hr", method: "GET", path: "/applications" },
    },
    sendMessageTool,
    finishTool,
  ],
} satisfies AgentConfig;
