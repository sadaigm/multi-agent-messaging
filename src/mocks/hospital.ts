import { Router } from "express";
import { patients } from "./data.js";

export const hospitalRouter = Router();

hospitalRouter.get("/patients", (_req, res) => {
  res.json({
    patients: patients.map((p) => ({
      id: p.id,
      name: p.name,
      ward: p.ward,
      policyNumber: p.policyNumber,
    })),
  });
});

hospitalRouter.get("/patients/:id", (req, res) => {
  const p = patients.find((x) => x.id === req.params.id);
  if (!p) return res.status(404).json({ error: "patient not found" });
  const totalCost = p.treatments.reduce((s, t) => s + t.cost, 0);
  res.json({ patient: p, totalCost });
});

// Hospital backend computing the claimable amount (90% of treatment cost).
hospitalRouter.post("/patients/:id/initiate-claim", (req, res) => {
  const p = patients.find((x) => x.id === req.params.id);
  if (!p) return res.status(404).json({ error: "patient not found" });
  const totalCost = p.treatments.reduce((s, t) => s + t.cost, 0);
  const claimedAmount = Math.round(totalCost * 0.9);
  res.json({
    ready: true,
    patientId: p.id,
    patientName: p.name,
    policyNumber: p.policyNumber,
    totalAmount: totalCost,
    claimedAmount,
    treatmentSummary: p.treatments.map((t) => t.name).join("; "),
    nextAction: "call insurance-agent create_claim with this payload",
  });
});
