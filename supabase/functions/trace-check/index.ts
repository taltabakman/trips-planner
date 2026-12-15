// Says whether Langfuse tracing is set up for the edge functions and what Langfuse answers to one test span.
// Shows only the start and length of the key and project id, never the values. Same check as Market Pulse's
// /api/trace-check and FinSight's /api/trace-check.
import { checkTracing } from "../_shared/trace.ts";

Deno.serve(async () =>
  new Response(JSON.stringify(await checkTracing(), null, 2), { headers: { "Content-Type": "application/json; charset=utf-8" } }));
