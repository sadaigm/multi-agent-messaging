import { Router } from "express";
import { applications } from "./data.js";

export const hrRouter = Router();

hrRouter.get("/applications", (_req, res) => {
  res.json({ applications });
});

hrRouter.post("/applications", (req, res) => {
  const b = req.body ?? {};
  const app = {
    id: `APP-${500 + applications.length + 1}`,
    jobId: b.jobId ?? "JOB-ENG-7",
    candidate: b.candidate ?? "New Candidate",
    cvSummary: b.cvSummary ?? "",
    yearsExp: b.yearsExp ?? 0,
    status: "New" as const,
    createdAt: Date.now(),
  };
  applications.push(app);
  res.status(201).json({ success: true, application: app });
});

// Screening scores a CV against the job criteria (mock heuristic).
hrRouter.post("/screen/:id", (req, res) => {
  const app = applications.find((x) => x.id === req.params.id);
  if (!app) return res.status(404).json({ error: "application not found" });
  const score = Math.min(100, app.yearsExp * 12 + 16);
  app.score = score;
  app.status = score >= 60 ? "Shortlisted" : "Rejected";
  res.json({
    success: true,
    application: app,
    shortlisted: app.status === "Shortlisted",
    nextAction:
      app.status === "Shortlisted"
        ? "call calendar-agent schedule_interview"
        : "no interview — reject",
  });
});

// Calendar books an interview slot.
hrRouter.post("/interviews/schedule", (req, res) => {
  const b = req.body ?? {};
  const app = applications.find((x) => x.id === b.applicationId);
  if (!app) return res.status(404).json({ error: "application not found" });
  const slot = "2026-07-28T10:00";
  app.status = "Interview Scheduled";
  app.interviewSlot = slot;
  res.json({ success: true, application: app, slot, invitesSent: true });
});
