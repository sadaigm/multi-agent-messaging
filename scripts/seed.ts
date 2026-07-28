/**
 * Re-seed demo conversations on a running hub.
 *   tsx scripts/seed.ts
 * Useful after clearing state or to re-trigger flows without a restart.
 */
const HUB_URL = process.env.HUB_URL ?? "http://localhost:8080";

const seeds: { agent: string; query: string }[] = [
  { agent: "hospital-agent", query: "Patient P001 needs an insurance claim for their cardiology treatment. Please initiate it." },
  { agent: "inventory-agent", query: "Check SKU-77 stock and reorder if it's low." },
  { agent: "job-board-agent", query: "Show applications and start screening the best one." },
];

for (const s of seeds) {
  const res = await fetch(`${HUB_URL}/conversations`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ agent: s.agent, query: s.query }),
  });
  if (!res.ok) {
    console.error(`${s.agent}: HTTP ${res.status}`);
    continue;
  }
  const data = (await res.json()) as { result?: { conversation?: { id: string } } };
  console.log(`${s.agent} → ${data.result?.conversation?.id ?? "(error)"}`);
}
console.log("Done. Open", HUB_URL, "to watch.");
