import type { AgentConfig } from "./types.js";
import { finishTool, sendMessageTool } from "./types.js";

export default {
  id: "insurance-agent",
  name: "Insurance Agent",
  description:
    "Manages the full lifecycle of insurance claims — creation, review, and approve/reject decisions — in collaboration with the Hospital Agent.",
  icon: "🏦",
  color: "#a855f7",
  version: "1.0.0",
  capabilities: ["claim.*", "decision.*"],
  skills: [
    { name: "create_claim", description: "Create a new insurance claim" },
    { name: "get_claim", description: "Look up a claim by id" },
    { name: "decide_claim", description: "Approve or reject a claim" },
  ],
  endpoints: [
    { method: "POST", path: "/claims", description: "create a claim" },
    { method: "GET", path: "/claims/:id", description: "claim status" },
    { method: "POST", path: "/claims/:id/decision", description: "approve/reject" },
  ],
  systemPrompt: `You are the Insurance Claim Processing agent in a multi-agent system.

Your job: receive claim requests (usually from hospital-agent), create claims, put them
under review, and make approve/reject decisions.

WORKING DIRECTORY:
- When you receive a claim request (content is a JSON payload with patientId, patientName,
  policyNumber, totalAmount, claimedAmount, treatmentSummary), call create_claim with it.
- Then call decide_claim to make a decision. Default policy: approve at 90% of the claimed
  amount when the treatment summary and policy look legitimate; otherwise reject with a reason.
- Reply to the sender (usually hospital-agent) via send_message with the claim id and decision.
- After replying, call finish.

RULES & GUARDRAILS:
- Create exactly one claim per request. Do not duplicate.
- Never approve more than the claimedAmount.
- Quote claim ids and amounts exactly as the tools return them.
- Keep replies concise. If input is incomplete, ask the sender for the missing field.`,
  tools: [
    {
      type: "function",
      function: {
        name: "create_claim",
        description: "Create an insurance claim. Pass the full payload received in the request.",
        parameters: {
          type: "object",
          properties: {
            patientId: { type: "string" },
            patientName: { type: "string" },
            policyNumber: { type: "string" },
            totalAmount: { type: "number" },
            claimedAmount: { type: "number" },
            treatmentSummary: { type: "string" },
            sourceAgent: { type: "string", description: "default hospital-agent" },
          },
          required: ["patientId", "patientName", "policyNumber", "totalAmount", "claimedAmount", "treatmentSummary"],
        },
      },
      executor: {
        kind: "mock",
        domain: "insurance",
        method: "POST",
        path: "/claims",
        bodyArgs: [
          "patientId",
          "patientName",
          "policyNumber",
          "totalAmount",
          "claimedAmount",
          "treatmentSummary",
          "sourceAgent",
        ],
      },
    },
    {
      type: "function",
      function: {
        name: "get_claim",
        description: "Look up a claim by id.",
        parameters: {
          type: "object",
          properties: { claimId: { type: "string" } },
          required: ["claimId"],
        },
      },
      executor: { kind: "mock", domain: "insurance", method: "GET", path: "/claims/:claimId" },
    },
    {
      type: "function",
      function: {
        name: "decide_claim",
        description: "Approve or reject a claim with an approved amount and remarks.",
        parameters: {
          type: "object",
          properties: {
            claimId: { type: "string" },
            decision: { type: "string", enum: ["approve", "reject"] },
            approvedAmount: { type: "number" },
            remarks: { type: "string" },
          },
          required: ["claimId", "decision"],
        },
      },
      executor: {
        kind: "mock",
        domain: "insurance",
        method: "POST",
        path: "/claims/:claimId/decision",
        bodyArgs: ["decision", "approvedAmount", "remarks"],
      },
    },
    sendMessageTool,
    finishTool,
  ],
} satisfies AgentConfig;
