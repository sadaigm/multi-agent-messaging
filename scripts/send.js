/**
 * CLI convenience: send a user query to an agent.
 *   tsx scripts/send.ts <agent-id> "<query>"
 *   tsx scripts/send.ts hospital-agent "Initiate a claim for P001"
 */
const HUB_URL = process.env.HUB_URL ?? "http://localhost:8080";
const [agent, ...rest] = process.argv.slice(2);
const query = rest.join(" ").trim();
if (!agent || !query) {
    console.error("Usage: tsx scripts/send.ts <agent-id> \"<query>\"");
    console.error("Agents: hospital-agent, insurance-agent, inventory-agent, procurement-agent, supplier-agent, job-board-agent, screening-agent, calendar-agent");
    process.exit(1);
}
const res = await fetch(`${HUB_URL}/conversations`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ agent, query }),
});
if (!res.ok) {
    console.error(`Failed: HTTP ${res.status}`, await res.text());
    process.exit(1);
}
const data = (await res.json());
const convId = data.result?.conversation?.id;
console.log(`Started conversation ${convId} with ${agent}.`);
console.log(`Watch it live:  ${HUB_URL}`);
console.log(`History:        curl ${HUB_URL}/conversations/${convId}/messages`);
export {};
//# sourceMappingURL=send.js.map