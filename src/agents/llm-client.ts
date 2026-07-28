/**
 * OpenAI-compatible chat client with streaming + tool-calling.
 *
 * POSTs to `${LLM_BASE_URL}/chat/completions` with stream:true and parses SSE chunks.
 * Robust to small-model (qwen3:4b) quirks: tolerates empty tool_calls arrays, partial
 * JSON in arguments, and a missing finish_reason. On connection failure, throws a typed
 * `LlmUnreachable` so the runtime can post a graceful log instead of crashing.
 */

// Local LLM boxes (e.g. 10.0.0.100 / Ollama) often use self-signed TLS certs.
// Allow that, scoped via env (default on). Done once at module load.
// Local LLM boxes (e.g. 10.0.0.100 / Ollama) often use self-signed TLS certs.
// Allow it, scoped via env (default on). The only TLS target in this process is the
// LLM endpoint, so relaxing verification process-wide is acceptable for the MVP.
// (Done before any fetch; takes effect on the next TLS handshake.)
const allowSelfSigned = process.env.LLM_ALLOW_SELF_SIGNED !== "false";
if (allowSelfSigned) {
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
}

export interface LlmMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: LlmToolCall[];
  tool_call_id?: string; // for role:"tool"
  name?: string;
  // qwen3-style "thinking" models stream reasoning before the answer. We capture
  // it so the agent can persist it for humans, but it must NEVER be re-sent to the
  // model (kept out of the runtime's context-build loop).
  reasoning?: string;
}

export interface LlmToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string }; // arguments is a JSON string
}

export interface LlmToolSpec {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface LlmChoice {
  message: {
    role: "assistant";
    content: string | null;
    tool_calls?: LlmToolCall[];
    reasoning?: string; // non-streamed path: Ollama returns reasoning at the top level
  };
  finish_reason: string | null;
}

export interface LlmResult {
  choices: LlmChoice[];
}

export class LlmUnreachable extends Error {
  constructor(message: string, public cause?: unknown) {
    super(message);
    this.name = "LlmUnreachable";
  }
}

export interface LlmConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
}

export function loadLlmConfig(): LlmConfig {
  return {
    baseUrl: (process.env.LLM_BASE_URL ?? "https://10.0.0.100/v1").replace(/\/+$/, ""),
    apiKey: process.env.LLM_API_KEY ?? "",
    model: process.env.LLM_MODEL ?? "qwen3:4b",
    // Safety net ONLY, not a turn deadline. qwen3 reasoning can run long; a slow
    // stream is normal and ends on finish_reason. This fires only if the socket
    // goes truly dead (no chunks for this long). Env-overridable.
    timeoutMs: Number(process.env.LLM_TIMEOUT_MS ?? 600000),
  };
}

/**
 * Non-streaming convenience call (used as a fallback / for simple probes).
 * Most agent turns use streamChat() below.
 */
export async function chat(
  cfg: LlmConfig,
  messages: LlmMessage[],
  tools?: LlmToolSpec[]
): Promise<LlmResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
  const url = `${cfg.baseUrl}/chat/completions`;
  const payload = { model: cfg.model, messages, tools, tool_choice: tools ? "auto" : undefined };
  try {
    logRequest("chat", url, payload);
    const res = await fetch(url, {
      method: "POST",
      headers: headers(cfg),
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!res.ok) {
      const txt = await safeText(res);
      logError("chat", url, payload, `HTTP ${res.status}`, txt.slice(0, 1000));
      throw new LlmUnreachable(`LLM HTTP ${res.status}: ${txt.slice(0, 300)}`);
    }
    const json = (await res.json()) as LlmResult & {
      choices?: Array<{ reasoning?: string }>;
    };
    // Ollama returns reasoning at the choice level for non-stream responses; lift it
    // into message.reasoning so both chat() and streamChat() expose it uniformly.
    for (const c of json.choices ?? []) {
      if (c.reasoning && c.message && !c.message.reasoning) {
        c.message.reasoning = c.reasoning;
      }
    }
    logResponse("chat", url, json);
    return json;
  } catch (e) {
    if (e instanceof LlmUnreachable) throw e;
    logError("chat", url, payload, "fetch-failed", e);
    throw new LlmUnreachable(`Cannot reach LLM at ${cfg.baseUrl}: ${errMsg(e)}`, e);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Streaming chat with tool-calling. Calls onDelta(text) as content streams, and
 * returns the assembled assistant message + tool_calls + finish_reason.
 */
export async function streamChat(
  cfg: LlmConfig,
  messages: LlmMessage[],
  tools: LlmToolSpec[] | undefined,
  onDelta?: (text: string) => void
): Promise<{ message: LlmMessage; finish_reason: string | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
  const url = `${cfg.baseUrl}/chat/completions`;
  const payload = {
    model: cfg.model,
    messages,
    tools,
    tool_choice: tools ? "auto" : undefined,
    stream: true,
  };
  try {
    logRequest("stream", url, payload);
    const res = await fetch(url, {
      method: "POST",
      headers: headers(cfg),
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!res.ok) {
      const txt = await safeText(res);
      logError("stream", url, payload, `HTTP ${res.status}`, txt.slice(0, 1000));
      throw new LlmUnreachable(`LLM HTTP ${res.status}: ${txt.slice(0, 300)}`);
    }
    if (!res.body) {
      logError("stream", url, payload, "no-body", "");
      throw new LlmUnreachable("LLM returned no body");
    }

    let content = "";
    let reasoning = ""; // qwen3 streams thinking in delta.reasoning BEFORE content
    let finish_reason: string | null = null;
    // accumulate tool_calls by index (streamed deltas arrive out of order / fragmented)
    const tcMap = new Map<number, { id: string; name: string; args: string }>();

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const data = trimmed.slice(5).trim();
        if (data === "[DONE]") continue;
        let json: any;
        try {
          json = JSON.parse(data);
        } catch {
          continue; // partial chunk, ignore
        }
        const choice = json?.choices?.[0];
        if (!choice) continue;
        if (choice.finish_reason) finish_reason = choice.finish_reason;
        const delta = choice.delta ?? {};
        // Thinking models stream reasoning first; we MUST consume it so the loop
        // progresses during the thinking phase (otherwise it looks stuck until the
        // safety-net timer). The turn ends on finish_reason, not on a clock.
        if (typeof delta.reasoning === "string" && delta.reasoning) {
          reasoning += delta.reasoning;
        }
        if (typeof delta.content === "string" && delta.content) {
          content += delta.content;
          onDelta?.(delta.content);
        }
        for (const dtc of delta.tool_calls ?? []) {
          const idx: number = dtc.index ?? 0;
          const slot = tcMap.get(idx) ?? { id: "", name: "", args: "" };
          if (dtc.id) slot.id = dtc.id;
          if (dtc.function?.name) slot.name += dtc.function.name;
          if (dtc.function?.arguments) slot.args += dtc.function.arguments;
          tcMap.set(idx, slot);
        }
      }
    }

    const tool_calls: LlmToolCall[] = [...tcMap.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, v], i) => ({
        id: v.id || `call_${i}`,
        type: "function" as const,
        function: { name: v.name, arguments: normalizeArgs(v.args) },
      }))
      .filter((tc) => tc.function.name);

    const message: LlmMessage = {
      role: "assistant",
      content: content || null,
      tool_calls: tool_calls.length ? tool_calls : undefined,
      reasoning: reasoning || undefined,
    };
    return { message, finish_reason };
  } catch (e) {
    if (e instanceof LlmUnreachable) throw e;
    if (e instanceof Error && e.name === "AbortError") {
      logError("stream", url, payload, "timeout", `after ${cfg.timeoutMs}ms`);
      throw new LlmUnreachable(`LLM timed out after ${cfg.timeoutMs}ms`);
    }
    logError("stream", url, payload, "fetch-failed", e);
    throw new LlmUnreachable(`Cannot reach LLM at ${cfg.baseUrl}: ${errMsg(e)}`, e);
  } finally {
    clearTimeout(timer);
  }
}

// --- Structured diagnostics: log the URL, payload, response, and error for every call.
// Enables debugging of timeouts / unreachable endpoints / bad responses without re-runs.
function logRequest(kind: string, url: string, payload: unknown): void {
  console.log(`[llm-client] -> ${kind} POST ${url}`);
  console.log(`[llm-client]    payload: ${safeStringify(payload).slice(0, 500)}`);
}

function logResponse(kind: string, url: string, response: unknown): void {
  console.log(`[llm-client] <- ${kind} 200 ${url}`);
  console.log(`[llm-client]    response: ${safeStringify(response)}`);
}

function logError(
  kind: string,
  url: string,
  payload: unknown,
  reason: string,
  detail: unknown
): void {
  console.error(`[llm-client] !! ${kind} ${reason} ${url}`);
  console.error(`[llm-client]    payload: ${safeStringify(payload)}`);
  console.error(`[llm-client]    error: ${safeStringify(detail)}`);
}

function safeStringify(v: unknown): string {
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

function headers(cfg: LlmConfig): Record<string, string> {
  const h: Record<string, string> = { "Content-Type": "application/json" };
  if (cfg.apiKey) h.Authorization = `Bearer ${cfg.apiKey}`;
  return h;
}

// qwen3:4b sometimes emits {} or empty arguments; coerce to valid JSON object string.
function normalizeArgs(args: string): string {
  const trimmed = (args ?? "").trim();
  if (!trimmed) return "{}";
  try {
    JSON.parse(trimmed);
    return trimmed;
  } catch {
    // Try to salvage: wrap if it looks like bare content
    return "{}";
  }
}

async function safeText(res: Response): Promise<string> {
  try {
    return await res.text();
  } catch {
    return "";
  }
}

function errMsg(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}
