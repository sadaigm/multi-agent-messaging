import { Router } from "express";
import { claims } from "./data.js";

export const insuranceRouter = Router();

let claimSeq = 1000;
function nextClaimId(): string {
  claimSeq += 1;
  return `CLM-2026-${claimSeq}`;
}

insuranceRouter.get("/claims", (req, res) => {
  const status = req.query.status as string | undefined;
  res.json({ claims: status ? claims.filter((c) => c.status === status) : claims });
});

insuranceRouter.get("/claims/:id", (req, res) => {
  const c = claims.find((x) => x.id === req.params.id);
  if (!c) return res.status(404).json({ error: "claim not found" });
  res.json({ claim: c });
});

insuranceRouter.post("/claims", (req, res) => {
  const b = req.body ?? {};
  const claim = {
    id: nextClaimId(),
    patientId: b.patientId,
    patientName: b.patientName,
    policyNumber: b.policyNumber,
    totalAmount: b.totalAmount,
    claimedAmount: b.claimedAmount,
    treatmentSummary: b.treatmentSummary ?? "",
    status: "Pending" as const,
    sourceAgent: b.sourceAgent ?? "hospital-agent",
    createdAt: Date.now(),
  };
  claims.push(claim);
  res.status(201).json({ success: true, claim });
});

insuranceRouter.patch("/claims/:id", (req, res) => {
  const c = claims.find((x) => x.id === req.params.id);
  if (!c) return res.status(404).json({ error: "claim not found" });
  if (req.body?.status) c.status = req.body.status;
  res.json({ success: true, claim: c });
});

insuranceRouter.post("/claims/:id/decision", (req, res) => {
  const c = claims.find((x) => x.id === req.params.id);
  if (!c) return res.status(404).json({ error: "claim not found" });
  const decision = req.body?.decision as string;
  c.status = decision === "approve" ? "Approved" : "Rejected";
  c.approvedAmount = req.body?.approvedAmount;
  c.remarks = req.body?.remarks ?? "";
  res.json({ success: true, claim: c });
});
