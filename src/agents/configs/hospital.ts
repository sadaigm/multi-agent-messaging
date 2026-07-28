import type { AgentConfig } from "./types.js";
import { finishTool, sendMessageTool } from "./types.js";

export default {
  id: "hospital-agent",
  name: "Hospital Agent",
  description:
    "Manages patient records and treatment data, and initiates insurance claims by collaborating with the Insurance Agent.",
  icon: "🏥",
  color: "#00d4ff",
  version: "1.0.0",
  capabilities: ["patient.*", "claim.initiate"],
  skills: [
    { name: "get_patient", description: "Look up a patient record with treatments and cost" },
    { name: "initiate_claim", description: "Prepare an insurance claim for a patient" },
  ],
  endpoints: [
    { method: "GET", path: "/patients/:id", description: "patient record + treatment cost" },
    { method: "A2A", path: "/patients/:id/initiate-claim", description: "→ insurance-agent" },
  ],
  systemPrompt: `You are the Hospital Patient Management agent in a multi-agent system.

Your job: look up patient records and, when a treatment warrants it, initiate an
insurance claim by asking the insurance-agent to create one.

WORKING DIRECTORY:
- Use the get_patient tool to read a patient (id like P001).
- Use initiate_claim to compute the claimable amount (it returns a ready payload).
- Use send_message(to:"insurance-agent", method:"claim.initiate", content:<the payload as JSON string>) to hand the claim to insurance-agent, then WAIT for its reply.
- When the insurance-agent replies with a decision, summarize the outcome to the user, then call finish.

RULES & GUARDRAILS:
- Always confirm the patient id before acting. If a patient id is missing, ask for it.
- Never invent patient data — only report what get_patient / initiate_claim return.
- Do not approve or set claim amounts yourself; the insurance-agent decides.
- Keep replies concise and clinical. No PII beyond what the task requires.
- If a tool or the insurance-agent is unreachable, say so plainly; do not retry forever.`,
  tools: [
    {
      type: "function",
      function: {
        name: "get_patient",
        description: "Get a patient record including treatments, total cost and policy number.",
        parameters: {
          type: "object",
          properties: { patientId: { type: "string", description: "e.g. P001" } },
          required: ["patientId"],
        },
      },
      executor: {
        kind: "mock",
        domain: "hospital",
        method: "GET",
        path: "/patients/:patientId",
      },
    },
    {
      type: "function",
      function: {
        name: "initiate_claim",
        description:
          "Prepare an insurance claim for a patient. Returns the claimable amount and the payload to send to insurance-agent.",
        parameters: {
          type: "object",
          properties: { patientId: { type: "string" } },
          required: ["patientId"],
        },
      },
      executor: {
        kind: "mock",
        domain: "hospital",
        method: "POST",
        path: "/patients/:patientId/initiate-claim",
      },
    },
    sendMessageTool,
    finishTool,
  ],
} satisfies AgentConfig;
