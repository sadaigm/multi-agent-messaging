import { request } from "node:https";
import { request as httpRequest } from "node:http";
import { URL } from "node:url";

/** Minimal JSON-RPC client + mock-API caller used by the agent runtime. */

export async function rpcCall(
  hubUrl: string,
  method: string,
  params: Record<string, unknown>
): Promise<unknown> {
  const body = JSON.stringify({ jsonrpc: "2.0", id: rid(), method, params });
  const data = await httpJson(hubUrl, "/rpc", "POST", body);
  const obj = data as { result?: unknown; error?: { code: number; message: string } };
  if (obj.error) throw new Error(`rpc ${method} failed: ${obj.error.message}`);
  return obj.result;
}

/**
 * Wait for the recipient's reply in a conversation.
 *
 * NOTE: this is the FALLBACK poll-based path, kept for callers without a runtime context
 * (tests). The production path is event-driven: the runtime parks a waiter on its open SSE
 * stream (see runtime.ts `awaitReply`) and resolves the instant the reply arrives — NO
 * message.history polling, NO 1.5s spin loop. Receiving a message and getting a reply now
 * use the same model: "when an event addressed to me arrives, I read it."
 *
 * send_message is request–reply: after posting, the sender's tool loop blocks until the
 * recipient produces its TERMINATING reply (the substantive answer it sends back via its
 * own send_message call) — e.g. the claim id + approve/reject decision, or a failure note.
 *
 * CRITICAL: we must NOT match the recipient's intermediate artifacts. While the recipient
 * works it emits thinking / tool_call / tool_result messages, all stamped `from: <recipient>`
 * with timestamps > sinceTs. Matching those (as the old `kind !== "query"` predicate did)
 * returns the FIRST artifact — a half-finished tool call or empty reasoning — long before
 * the real answer exists, so the sender reasons over garbage and the true reply is lost.
 *
 * So we match only a message that is BOTH directed back at us (`to` === the sender) AND
 * one of the reply-shaped kinds (reply / log). Internal artifacts (thinking, tool_call,
 * tool_result) and the original query are excluded.
 *
 * Returns the matching message, or null on timeout.
 */
export async function waitForReply(
  hubUrl: string,
  conversationId: string,
  fromAgent: string,
  sinceTs: number,
  timeoutMs = 90000,
  senderId: string
): Promise<{ from: string; content: string; kind: string } | null> {
  const deadline = Date.now() + timeoutMs;
  // Only these kinds constitute a substantive, terminable answer from the recipient.
  const REPLY_KINDS = new Set(["reply", "log"]);
  while (Date.now() < deadline) {
    const data = (await rpcCall(hubUrl, "message.history", {
      conversation_id: conversationId,
      limit: 50,
    })) as {
      messages?: {
        from: string;
        to?: string;
        content: string;
        kind: string;
        timestamp: number;
      }[];
    };
    const msgs = data.messages ?? [];
    // Find the recipient's terminating reply. Check DIRECTION first — is this addressed
    // to me? If not, it isn't my reply no matter who sent it (insurance may post a message
    // addressed to user or broadcast to * while it works; those are not hospital's answer).
    // Only once we know it's pointed at us do we confirm the AUTHOR is the agent we asked.
    // Order matters: gating on `to` first prevents latching onto a message that merely
    // happens to be `from` the awaited agent but is meant for someone else.
    const reply = msgs.find(
      (m) =>
        m.to === senderId &&        // 1) addressed TO me
        m.from === fromAgent &&      // 2) ...by the agent I'm waiting on
        m.timestamp > sinceTs &&     // 3) ...after I asked
        REPLY_KINDS.has(m.kind)      // 4) ...and it's a reply-shaped kind (reply / log)
    );
    if (reply) return { from: reply.from, content: reply.content, kind: reply.kind };
    await delay(1500);
  }
  return null;
}

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export async function mockCall(
  hubUrl: string,
  domain: string,
  path: string,
  method: "GET" | "POST" | "PATCH",
  body?: unknown
): Promise<unknown> {
  const suffix = `/mock/${domain}${path}`;
  const data = await httpJson(
    hubUrl,
    suffix,
    method,
    body !== undefined ? JSON.stringify(body) : undefined
  );
  return data;
}

function rid(): number {
  // simple incrementing id per process
  ridCounter += 1;
  return ridCounter;
}
let ridCounter = 0;

/** Streaming EventSource-like reader for GET /events. Returns an async iterator of events. */
export function subscribeEvents(
  hubUrl: string,
  onEvent: (type: string, payload: any) => void
): () => void {
  const url = new URL("/events", hubUrl);
  const lib = url.protocol === "https:" ? request : httpRequest;
  const req = lib(
    url,
    { method: "GET", headers: { Accept: "text/event-stream" } },
    (res) => {
      res.setEncoding("utf8");
      let buf = "";
      res.on("data", (chunk: string) => {
        buf += chunk;
        const blocks = buf.split("\n\n");
        buf = blocks.pop() ?? "";
        for (const block of blocks) {
          let type = "message";
          let dataStr = "";
          for (const line of block.split("\n")) {
            if (line.startsWith("event:")) type = line.slice(6).trim();
            else if (line.startsWith("data:")) dataStr += line.slice(5).trim();
          }
          if (!dataStr) continue; // keepalive comments
          let payload: any;
          try {
            payload = JSON.parse(dataStr);
          } catch {
            continue;
          }
          onEvent(type, payload);
        }
      });
      res.on("error", () => {/* will be retried by caller if needed */});
    }
  );
  req.on("error", () => {/* swallow; runtime may retry */});
  req.end();
  return () => req.destroy();
}

function httpJson(
  hubUrl: string,
  path: string,
  method: "GET" | "POST" | "PATCH",
  body?: string
): Promise<unknown> {
  const url = new URL(path, hubUrl);
  const lib = url.protocol === "https:" ? request : httpRequest;
  return new Promise((resolve, reject) => {
    const req = lib(
      url,
      {
        method,
        headers: {
          "Content-Type": "application/json",
          ...(body ? { "Content-Length": Buffer.byteLength(body) } : {}),
        },
      },
      (res) => {
        let data = "";
        res.setEncoding("utf8");
        res.on("data", (c: string) => (data += c));
        res.on("end", () => {
          if (!data) return resolve({});
          try {
            resolve(JSON.parse(data));
          } catch {
            resolve(data);
          }
        });
      }
    );
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}
