// Langfuse tracing for the AI functions, with no SDK: spans are sent as OTLP/JSON to Langfuse's OpenTelemetry endpoint.
// Same scheme as Market Pulse and FinSight: one trace per request or run, a generation per model call (input, output,
// model, tokens, cost) and a span per agent tool call, nested the way they ran. Traces carry the app name as
// service.name and first tag, the Supabase user id (never the email) and, for chats, the chat session id.
//
// Off unless the LANGFUSE_SECRET_KEY and LANGFUSE_PROJECT_ID secrets are set; LANGFUSE_HOST picks the region (default
// EU, https://cloud.langfuse.com). Tracing never fails a request: export errors are only logged.
import { AsyncLocalStorage } from "node:async_hooks";

type Row = Record<string, any>;
export const APP = "trip-planner";
// Pasted values sometimes carry spaces, newlines or quotes; strip them.
const env = (k: string) => (Deno.env.get(k) ?? "").trim().replace(/^["'\s]+|["'\s]+$/g, "");
const SECRET = env("LANGFUSE_SECRET_KEY");
const PROJECT = env("LANGFUSE_PROJECT_ID");
const HOST = (env("LANGFUSE_HOST") || "https://cloud.langfuse.com").replace(/\/+$/, "");
export const tracing = !!(SECRET && PROJECT);
const ENV = "production";
const MAX = 60_000; // characters kept of any one input or output

const als = new AsyncLocalStorage<{ trace: Trace; parent: string }>();
const hex = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");
const nanos = (ms: number) => `${BigInt(Math.round(ms)) * 1000000n}`;
const clip = (v: unknown) => {
  let s: string;
  try { s = typeof v === "string" ? v : JSON.stringify(v); } catch { s = String(v); }
  return s && s.length > MAX ? s.slice(0, MAX) + "…[truncated]" : s;
};
function attr(key: string, v: unknown) {
  if (v == null) return null;
  if (typeof v === "boolean") return { key, value: { boolValue: v } };
  if (typeof v === "number") return { key, value: Number.isInteger(v) ? { intValue: String(v) } : { doubleValue: v } };
  if (Array.isArray(v)) return { key, value: { arrayValue: { values: v.map((x) => ({ stringValue: String(x) })) } } };
  return { key, value: { stringValue: String(v) } };
}

// onlyIfAi: drop the trace when no model was called (e.g. a scheduled check that had nothing to ask).
interface TraceOpts { userId?: string; sessionId?: string; tags?: string[]; input?: unknown; metadata?: Row; type?: string; onlyIfAi?: boolean }
interface SpanOpts { id?: string; parent?: string; name: string; type: string; start: number; end?: number; input?: unknown; output?: unknown; error?: unknown; attrs?: Row; metadata?: Row }

export class Trace {
  id = hex(16);
  rootId = hex(8);
  done = false;
  private spans: SpanOpts[] = [];
  private common: Row;
  private root: SpanOpts;
  private onlyIfAi: boolean;
  constructor(name: string, { userId, sessionId, tags = [], input, metadata = {}, type = "agent", onlyIfAi = false }: TraceOpts) {
    this.onlyIfAi = onlyIfAi;
    // Langfuse filters on these only when every span carries them; they are added when the trace is sent.
    this.common = { "langfuse.trace.name": name, "langfuse.user.id": userId, "langfuse.session.id": sessionId,
      "langfuse.trace.tags": [APP, ...tags], "langfuse.environment": ENV };
    this.root = { id: this.rootId, name, type, start: Date.now(), input, metadata };
  }
  // A chat session can start during the request; set it before end().
  setSession(id: string | null | undefined) { if (id) this.common["langfuse.session.id"] = id; }
  add(s: SpanOpts) {
    const id = s.id ?? hex(8);
    this.spans.push({ ...s, id, end: s.end ?? Date.now() });
    return id;
  }
  // Closes the root span and sends everything. Safe to call once; resolves even when Langfuse is unreachable.
  async end(output?: unknown, error?: unknown) {
    if (this.done) return;
    this.done = true;
    if (this.onlyIfAi && !error && !this.spans.some((s) => s.type === "generation")) return;
    this.add({ ...this.root, output, error });
    await send(this.otlp());
  }
  otlp() {
    return this.spans.map((s) => {
      const a: Row = { ...this.common, "langfuse.observation.type": s.type, "langfuse.observation.input": s.input === undefined ? null : clip(s.input),
        "langfuse.observation.output": s.output === undefined ? null : clip(s.output), ...(s.attrs ?? {}) };
      if (s.error) Object.assign(a, { "langfuse.observation.level": "ERROR", "langfuse.observation.status_message": String(s.error).slice(0, 500) });
      for (const [k, v] of Object.entries(s.metadata ?? {})) if (v != null) a[`langfuse.observation.metadata.${k}`] = typeof v === "object" ? clip(v) : v;
      return {
        traceId: this.id, spanId: s.id, ...(s.parent ? { parentSpanId: s.parent } : {}), name: s.name, kind: 1,
        startTimeUnixNano: nanos(s.start), endTimeUnixNano: nanos(s.end!),
        attributes: Object.entries(a).map(([k, v]) => attr(k, v)).filter(Boolean),
        status: s.error ? { code: 2, message: String(s.error).slice(0, 500) } : { code: 1 },
      };
    });
  }
}

async function post(spans: Row[]) {
  const body = { resourceSpans: [{ resource: { attributes: [attr("service.name", APP)] }, scopeSpans: [{ scope: { name: APP }, spans }] }] };
  try {
    const res = await fetch(`${HOST}/api/public/otel/v1/traces`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${SECRET}`, "langfuse-project-id": PROJECT, "x-langfuse-ingestion-version": "4" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(4000),
    });
    return { ok: res.ok, status: res.status, body: (await res.text().catch(() => "")).slice(0, 300) };
  } catch (e) {
    return { error: (e as Error)?.message ?? String(e) };
  }
}
async function send(spans: Row[]) {
  if (!tracing || !spans.length) return;
  const r: Row = await post(spans);
  if (r.error) console.error("langfuse export failed", r.error);
  else if (!r.ok) console.error("langfuse export", r.status, r.body);
}

// Runs fn inside a new trace and returns its result; the caller ends the trace (see traced() for the usual case).
export function startTrace<T>(name: string, opts: TraceOpts, fn: (t: Trace) => T): T {
  const trace = new Trace(name, opts);
  return als.run({ trace, parent: trace.rootId }, () => fn(trace));
}

// Runs fn in a new trace and ends it with fn's result as the output, or the error.
export async function traced<T>(name: string, opts: TraceOpts, fn: (t: Trace) => Promise<T>): Promise<T> {
  return startTrace(name, opts, async (trace) => {
    try {
      const out = await fn(trace);
      await trace.end(out, (out as Row)?.error);
      return out;
    } catch (e) {
      await trace.end(undefined, (e as Error)?.message ?? String(e));
      throw e;
    }
  });
}

// A child span (e.g. one tool call) of whatever is current; model calls made inside fn nest under it.
export async function span<T>(name: string, type: string, input: unknown, fn: () => Promise<T> | T): Promise<T> {
  const cur = als.getStore();
  if (!cur) return await fn();
  const id = hex(8), start = Date.now();
  try {
    const out = await als.run({ trace: cur.trace, parent: id }, async () => await fn());
    cur.trace.add({ id, parent: cur.parent, name, type, start, input, output: out, error: (out as Row)?.error });
    return out;
  } catch (e) {
    cur.trace.add({ id, parent: cur.parent, name, type, start, input, error: (e as Error)?.message ?? String(e) });
    throw e;
  }
}

// Records one model call under the current span. data: OpenRouter's response (or, when streamed, { model, usage }).
export function generation({ name, start, body, data, message, error }: { name: string; start: number; body: Row; data?: Row; message?: Row; error?: unknown }) {
  const cur = als.getStore();
  if (!cur) return;
  const u = data?.usage ?? {};
  const { messages, tools, ...params } = body;
  cur.trace.add({
    parent: cur.parent, name, type: "generation", start, input: messages,
    output: message ? { content: message.content ?? null, tool_calls: message.tool_calls, annotations: message.annotations } : undefined,
    error,
    attrs: {
      "langfuse.observation.model.name": data?.model || body.model,
      "langfuse.observation.model.parameters": clip({ max_tokens: params.max_tokens, temperature: params.temperature, tool_choice: params.tool_choice, reasoning: params.reasoning }),
      "langfuse.observation.usage_details": u.prompt_tokens != null ? JSON.stringify({ input: u.prompt_tokens, output: u.completion_tokens, total: u.total_tokens,
        ...(u.completion_tokens_details?.reasoning_tokens ? { reasoning: u.completion_tokens_details.reasoning_tokens } : {}) }) : null,
      "langfuse.observation.cost_details": typeof u.cost === "number" ? JSON.stringify({ total: u.cost }) : null,
    },
    metadata: { tools: tools?.map((t: Row) => t.function?.name), provider: data?.provider },
  });
}
// OpenRouter adds token counts and cost to the response when asked; only asked while tracing.
export const withUsage = (body: Row) => (tracing ? { ...body, usage: { include: true } } : body);

// For the trace-check function: what is configured (without revealing it) and Langfuse's answer to one test span.
export async function checkTracing() {
  const conf = { secretKey: SECRET ? `${SECRET.slice(0, 6)}… (${SECRET.length} chars)` : "missing", projectId: PROJECT ? `${PROJECT.slice(0, 3)}…${PROJECT.slice(-2)} (${PROJECT.length} chars)` : "missing", host: HOST };
  if (!tracing) return { tracing: false, ...conf };
  const t = new Trace("trace-check", { tags: ["trace-check"], type: "span" });
  t.add({ id: t.rootId, name: "trace-check", type: "span", start: Date.now() - 5, input: "test", output: "ok" });
  return { tracing: true, ...conf, langfuse: await post(t.otlp()) };
}
