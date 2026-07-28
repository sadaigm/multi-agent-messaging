import { randomUUID } from "node:crypto";

/** Prefixed crypto.randomUUID helpers — no external uuid dependency. */
export const msgId = (): string => `MSG-${shortUUID()}`;
export const conversationId = (): string => `CNV-${shortUUID()}`;
export const taskId = (): string => `TSK-${shortUUID()}`;
export const toolCallId = (): string => `TC-${shortUUID()}`;
export const artifactId = (prefix = "ART"): string => `${prefix}-${shortUUID()}`;

function shortUUID(): string {
  // First segment of uuidv4 is plenty unique for an MVP, and reads better in logs.
  return randomUUID().split("-")[0]!.toUpperCase();
}
