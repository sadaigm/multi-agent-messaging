import { Router } from "express";
import { purchaseOrders, stock } from "./data.js";

export const supplyChainRouter = Router();

let poSeq = 7700;
function nextPoId(): string {
  poSeq += 1;
  return `PO-${poSeq}`;
}

supplyChainRouter.get("/stock/:sku", (req, res) => {
  const s = stock.find((x) => x.sku === req.params.sku);
  if (!s) return res.status(404).json({ error: "sku not found" });
  const belowThreshold = s.onHand < s.threshold;
  res.json({ ...s, belowThreshold, reorderQty: belowThreshold ? s.threshold * 2 - s.onHand : 0 });
});

supplyChainRouter.post("/purchase-orders", (req, res) => {
  const b = req.body ?? {};
  const po = {
    id: nextPoId(),
    sku: b.sku,
    qty: b.qty,
    status: "Open" as const,
    amount: (b.qty ?? 0) * 250, // mock unit price
    supplier: b.supplier ?? "supplier-agent",
    createdAt: Date.now(),
  };
  purchaseOrders.push(po);
  res.status(201).json({ success: true, po });
});

supplyChainRouter.get("/purchase-orders", (_req, res) => {
  res.json({ purchaseOrders });
});

supplyChainRouter.post("/purchase-orders/:id/approve", (req, res) => {
  const po = purchaseOrders.find((x) => x.id === req.params.id);
  if (!po) return res.status(404).json({ error: "po not found" });
  po.status = "Approved";
  res.json({ success: true, po });
});

// Supplier receives an approved PO and confirms dispatch.
supplyChainRouter.post("/orders", (req, res) => {
  const b = req.body ?? {};
  const po = purchaseOrders.find((x) => x.id === b.poId);
  if (po) po.status = "Dispatched";
  const etaDays = 2;
  res.status(201).json({ success: true, poId: b.poId, dispatched: true, etaDays, eta: `${etaDays}d` });
});
