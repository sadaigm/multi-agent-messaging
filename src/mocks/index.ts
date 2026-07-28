import { Router } from "express";
import { hospitalRouter } from "./hospital.js";
import { insuranceRouter } from "./insurance.js";
import { supplyChainRouter } from "./supply-chain.js";
import { hrRouter } from "./hr.js";

/**
 * Mounts each domain's mock API under /mock/<domain>.
 * Mock state is in-memory and MUTABLE, so create_claim persists a claim a later
 * get_claim can read — giving the LLM tool loop a realistic, reproducible flow.
 */
export const mocksRouter = Router();
mocksRouter.use("/hospital", hospitalRouter);
mocksRouter.use("/insurance", insuranceRouter);
mocksRouter.use("/supply", supplyChainRouter);
mocksRouter.use("/hr", hrRouter);
