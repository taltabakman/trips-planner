// Usage: node tests/trace.test.mjs (Node 22.13 or later)
// Tests trip-planner's _shared/trace.ts under Node (types stripped) with a Deno.env stub and a fake Langfuse.
import { stripTypeScriptTypes } from "node:module";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
const ENV = { LANGFUSE_SECRET_KEY: '"sk-lf-test"', LANGFUSE_PROJECT_ID: " proj-1 " };
globalThis.Deno = { env: { get: (k) => ENV[k] } };
const exports = [];
globalThis.fetch = async (url, opts) => { exports.push({ url, headers: opts.headers, body: JSON.parse(opts.body) }); return new Response("{}", { status: 200 }); };
const out = join(mkdtempSync(join(tmpdir(), "trace-")), "trace-ts.mjs");
writeFileSync(out, stripTypeScriptTypes(readFileSync(new URL("../supabase/functions/_shared/trace.ts", import.meta.url), "utf8")));
const T = await import(pathToFileURL(out).href);
let pass = 0, fail = 0;
const check = (n, c, x) => { if (c) { pass++; console.log("PASS", n); } else { fail++; console.log("FAIL", n, x ?? ""); } };
const A = (s, k) => { const a = s.attributes.find((x) => x.key === k)?.value; return a && (a.stringValue ?? a.intValue ?? a.doubleValue ?? a.boolValue ?? a.arrayValue?.values.map((v) => v.stringValue)); };

// Mimic the trip assistant: two rounds, one tool call that makes a nested model call; session set at the end.
const r = await T.traced("trip-assistant", { userId: "uid-1", tags: ["trip-assistant"], input: { message: "hi" } }, async (trace) => {
  T.generation({ name: "round 1", start: Date.now() - 50, body: { model: "m", messages: [{ role: "user", content: "hi" }], tools: [{ function: { name: "get_weather" } }], max_tokens: 10 },
    data: { model: "anthropic/x", usage: { prompt_tokens: 100, completion_tokens: 5, total_tokens: 105, cost: 0.001 } }, message: { content: "", tool_calls: [{ function: { name: "get_weather" } }] } });
  const w = await T.span("get_weather", "tool", { day: 1 }, async () => {
    T.generation({ name: "inner", start: Date.now(), body: { model: "m", messages: [] }, message: { content: "x" } });
    return { temp: -3 };
  });
  T.generation({ name: "round 2", start: Date.now(), body: { model: "m", messages: [] }, message: { content: "Cold." } });
  const res = { reply: "Cold.", session_id: "sess-9", weather: w };
  trace.setSession(res.session_id);
  return res;
});
check("traced returns fn result", r.reply === "Cold.");
check("one export with headers, quotes stripped", exports.length === 1 && exports[0].headers.Authorization === "Bearer sk-lf-test" && exports[0].headers["langfuse-project-id"] === "proj-1"
  && exports[0].url === "https://cloud.langfuse.com/api/public/otel/v1/traces" && exports[0].headers["x-langfuse-ingestion-version"] === "4");
const body = exports[0].body.resourceSpans[0];
check("service.name trip-planner", body.resource.attributes[0].value.stringValue === "trip-planner" && body.scopeSpans[0].scope.name === "trip-planner");
const spans = body.scopeSpans[0].spans, by = (n) => spans.find((s) => s.name === n);
console.log("  spans:", spans.map((s) => `${s.name}[${A(s, "langfuse.observation.type")}]${s.parentSpanId ? "<" + spans.find((p) => p.spanId === s.parentSpanId)?.name : ""}`).join(", "));
const root = by("trip-assistant");
check("root agent with input/output", A(root, "langfuse.observation.type") === "agent" && !root.parentSpanId && /Cold/.test(A(root, "langfuse.observation.output")));
check("session set late applies to all spans", spans.every((s) => A(s, "langfuse.session.id") === "sess-9" && A(s, "langfuse.user.id") === "uid-1"));
check("tags: app first", JSON.stringify(A(root, "langfuse.trace.tags")) === '["trip-planner","trip-assistant"]');
check("nesting: rounds+tool under root, inner under tool", by("round 1").parentSpanId === root.spanId && by("get_weather").parentSpanId === root.spanId && by("inner").parentSpanId === by("get_weather").spanId);
check("usage + cost", JSON.parse(A(by("round 1"), "langfuse.observation.usage_details")).total === 105 && JSON.parse(A(by("round 1"), "langfuse.observation.cost_details")).total === 0.001);
check("withUsage adds usage.include", T.withUsage({ a: 1 }).usage?.include === true);

// Error path
exports.length = 0;
await T.traced("site-alerts", { tags: ["site-alerts", "cron"] }, async () => { throw new Error("boom"); }).catch(() => {});
const er = exports[0].body.resourceSpans[0].scopeSpans[0].spans[0];
check("thrown error → root ERROR", A(er, "langfuse.observation.level") === "ERROR" && er.status.code === 2 && /boom/.test(A(er, "langfuse.observation.status_message")));
// Run log with error field → ERROR too
exports.length = 0;
await T.traced("site-alerts", {}, async () => ({ summary: "x", error: "forecast failed" }));
check("output.error → root ERROR", A(exports[0].body.resourceSpans[0].scopeSpans[0].spans[0], "langfuse.observation.level") === "ERROR");
// trace-check
exports.length = 0;
const c = await T.checkTracing();
check("checkTracing reports and sends", c.tracing === true && c.secretKey.startsWith("sk-lf-") && c.langfuse.ok && exports.length === 1);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
