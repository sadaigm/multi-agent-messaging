/**
 * Standalone store for the latest agent-memory snapshots pushed by each agent.
 *
 * Agent memory lives in-process inside each agent child (see runtime.ts `agentMemory`).
 * To surface it in the dashboard, agents push a snapshot to the hub after each turn via
 * the `agent.memory` RPC; the hub stores it here. This is deliberately OUTSIDE the
 * `Repository` interface — it's an ephemeral debug/inspection view, not first-class
 * domain state, so it doesn't belong on the persistence boundary (and needs no Prisma impl).
 */

// One conversation's remembered turns, as the agent sees them (already LLM-shaped).
export interface MemConversation {
  conversationId: string;
  turns: unknown[]; // MemTurn[] from runtime — user/assistant/tool, well-paired
  updatedAt: number;
}

const byAgent = new Map<string, Map<string, MemConversation>>(); // agentId → (convId → snapshot)

export function setAgentMemory(agentId: string, convs: MemConversation[]): void {
  const map = new Map<string, MemConversation>();
  for (const c of convs) map.set(c.conversationId, c);
  byAgent.set(agentId, map);
}

export function listAgentMemory(): Record<string, MemConversation[]> {
  const out: Record<string, MemConversation[]> = {};
  for (const [agentId, map] of byAgent) {
    out[agentId] = [...map.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  }
  return out;
}
