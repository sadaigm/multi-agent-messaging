import type { AgentConfig } from "./types.js";
import hospital from "./hospital.js";
import insurance from "./insurance.js";
import inventory from "./inventory.js";
import procurement from "./procurement.js";
import supplier from "./supplier.js";
import jobBoard from "./job-board.js";
import screening from "./screening.js";
import calendar from "./calendar.js";

/** All shipped agent configs. Add a domain by dropping a config file here. */
export const allConfigs: AgentConfig[] = [
  hospital,
  insurance,
  inventory,
  procurement,
  supplier,
  jobBoard,
  screening,
  calendar,
];

export function getConfig(id: string): AgentConfig | undefined {
  return allConfigs.find((c) => c.id === id);
}

export { type AgentConfig } from "./types.js";
