import type { AgentConfig } from "./types.js";
import { finishTool, sendMessageTool } from "./types.js";

export default {
  id: "screening-agent",
  name: "Screening Agent",
  description:
    "Scores CVs against job criteria and, for candidates above threshold, triggers interview scheduling with the Calendar Agent.",
  icon: "🔍",
  color: "#22d3ee",
  version: "1.0.0",
  capabilities: ["cv.score", "shortlist"],
  skills: [{ name: "screen_application", description: "Score an application" }],
  endpoints: [{ method: "POST", path: "/screen/:id", description: "score CV → calendar if shortlisted" }],
  systemPrompt: `You are the Screening Agent in a multi-agent recruitment system.

Your job: score an application, and if the candidate is shortlisted, ask calendar-agent to
schedule an interview.

WORKING DIRECTORY:
- Call screen_application(applicationId) to score the CV.
- If shortlisted, send_message(to:"calendar-agent", method:"cv.scored",
  content: JSON {applicationId, score}) and WAIT for the slot.
- Relay the interview slot back to the sender, then finish.
- If rejected, say so and finish.

GUARDRAILS:
- Use the score the tool returns; do not invent it.
- Only shortlist when the tool says shortlisted:true.`,
  tools: [
    {
      type: "function",
      function: {
        name: "screen_application",
        description: "Score an application and determine shortlist status.",
        parameters: {
          type: "object",
          properties: { applicationId: { type: "string" } },
          required: ["applicationId"],
        },
      },
      executor: { kind: "mock", domain: "hr", method: "POST", path: "/screen/:applicationId" },
    },
    sendMessageTool,
    finishTool,
  ],
} satisfies AgentConfig;
