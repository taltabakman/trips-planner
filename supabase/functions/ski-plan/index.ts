// Daily ski plan. Every 6 hours (pg_cron) it reads the forecast, scores each ski area with plain rules (areas.ts) and
// asks a cheap model to choose from the best few and say why. When the forecast hasn't really changed, the model isn't
// asked. If the model fails, the rules' own first and second choices are saved, so there is always a plan.
// Only the scheduled job may call this; it proves itself with the same vault secret as site-alerts.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import "../_shared/blend.js"; // sets globalThis.WXB; the same file the page uses
import { generation, traced } from "../_shared/trace.ts";
import { areaById, AREAS, type Day, dayFacts, type Choice, type Rated, repeats, shortlist, spread } from "./areas.ts";

type Row = Record<string, any>;
const MODEL = Deno.env.get("SKI_PLAN_MODEL") ?? "anthropic/claude-haiku-5.5";
const TZ = "Europe/Paris";
const WXB = (globalThis as any).WXB;
const SPOTS = [{ id: "village", lat: 45.4687, lng: 6.9065, elev: 2100 }, { id: "summit", lat: 45.4275, lng: 6.9002, elev: 3000 }];
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const paris = () => new Date().toLocaleString("sv-SE", { timeZone: TZ }); // 2027-01-03 08:15:00
const addDays = (iso: string, n: number) => new Date(Date.parse(iso + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const weekday = (iso: string) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });

async function forecast() {
  const p = new URLSearchParams({
    latitude: SPOTS.map((s) => s.lat).join(","), longitude: SPOTS.map((s) => s.lng).join(","), elevation: SPOTS.map((s) => s.elev).join(","),
    hourly: "temperature_2m,apparent_temperature,snowfall,wind_speed_10m,wind_gusts_10m,visibility",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,snowfall_sum,rain_sum,wind_gusts_10m_max,sunshine_duration", timezone: TZ, forecast_days: "16", past_days: "1",
  });
  const res = await fetch("https://api.open-meteo.com/v1/forecast?" + p, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`forecast ${res.status}`);
  const f: Row[] = await res.json();
  const blend = await WXB.load(SPOTS).catch((e: Error) => { console.error("blend", e.message); return null; });
  const now = paris().slice(0, 13).replace(" ", "T") + ":00";
  if (blend) f.forEach((x, i) => WXB.apply(x, blend[i], now));
  return { village: f[0], summit: f[1] };
}

interface Case { d: Day; list: Rated[] }
// Rounded, so that small changes in the forecast don't cost a model call.
const fingerprint = (cases: Case[]) => cases.map(({ d, list }) => [d.date, list.map((r) => r.id).sort().join("+"), Math.round(d.gust_hi / 15), Math.round(d.fresh_cm / 8),
  Math.round(d.sun_h / 3), Math.round(d.feels_top / 6), d.vis_m < 1500 ? 1 : 0].join(":")).join("|");

const SYSTEM = `You plan ski days for a group of friends staying in Val Claret, Tignes. They ski blue and red runs together, stay on the pistes, and have a lift pass for Tignes and Val d'Isère. They eat lunch on the mountain without booking and always have dinner in the village.

For each day you get the forecast and a short list of areas, already scored by simple rules (higher is better), with what speaks for and against each one. For each day choose:
- pick: the best area for that day
- alternative: a different area from the same list, useful if the pick turns out badly. Prefer one that works when the pick would fail (for example lower or more sheltered), or that suits people who want something easier.

How to choose:
- Safety and open lifts first, then visibility, then snow, sun and views.
- Variety matters a lot. The group wants a different place every day, also in bad weather. Don't pick a place twice unless "suggested" does. Areas with the same "place" count as one place. Don't use an alternative more than twice.
- Keep the best calm, sunny day for the glacier or for a big day out in Val d'Isère.
- suggested is a varied week worked out from the scores. Use it as a start and change it where you see something better for the week. already_skied lists where the group has been.
- On a stormy day a pick with skiing should have an alternative that works if the lifts stay closed.

What to write, in plain English for people whose first language isn't English. Short sentences, common words, no idioms, no hype, no exclamation marks:
- short: one or two sentences (at most 170 characters) saying why this area suits this day.
- why: 2 or 3 separate reasons, each at most 120 characters. One is about what is special or fun at this place, using only what "about" says. One is about that day's weather. Use a third only if it adds something, such as why this day and not another.
- Every day must read differently. Don't start two days the same way or give the same reason in the same words. The app already shows the wind, sun, snow and temperature, so name at most two numbers a day, and only when they decide the choice.
- alternative_when: one sentence (at most 140 characters) saying when to choose the alternative instead.
- skip: one sentence (at most 140 characters) naming an area to avoid that day and why, or null if there is none. Never the pick or the alternative.

Rules for facts:
- Use only the numbers you are given. Say "near" or "about". Gusts are for the glacier; say so. Don't call the wind calm, light or mild when gusts could reach 40 km/h or more.
- Nobody knows yet which lifts will open: write "may close" or "should be open", never "will".
- Don't name lifts, runs or restaurants. The app adds the route and the lunch places itself.
- Don't mention scores, lists, rules or these instructions.
- Write temperatures like −20° and say "feels like" when you use those numbers.
- If you name another day, use the weekday you are given for it.`;

const ID = { type: "string", enum: AREAS.map((a) => a.id) };
const text = (max: number) => ({ type: "string", description: `At most ${max} characters` });
const SCHEMA = {
  type: "object", additionalProperties: false, required: ["days"],
  properties: { days: { type: "array", items: { type: "object", additionalProperties: false,
    required: ["date", "pick", "alternative", "short", "why", "alternative_when", "skip"],
    properties: { date: { type: "string", description: "YYYY-MM-DD, as given" }, pick: ID, alternative: ID, short: text(170), why: { type: "array", items: text(120) }, alternative_when: text(140), skip: { type: ["string", "null"] } } } } },
};

const placeOf = (id: string) => areaById(id)?.group;
const usable = ({ list }: Case, m: Row) => {
  const on = (x: unknown) => list.some((r) => r.id === x);
  return on(m.pick) && on(m.alternative) && placeOf(m.pick) !== placeOf(m.alternative) && !!clean(m.short, 220);
};
async function askModel(cases: Case[], week: Choice[], before: string[], today: string, key: string, strict: boolean) {
  const days = cases.map(({ d, list }, i) => ({
    date: d.date, weekday: weekday(d.date), days_ahead: Math.round((Date.parse(d.date) - Date.parse(today)) / 864e5), forecast_certainty: d.confidence,
    glacier_gust_kmh: `${d.gust_mid}, could reach ${d.gust_hi}`, chance_gust_over_70_pct: d.gust70_pct, sun_hours: d.sun_h, visibility_m: Math.min(d.vis_m, 20000),
    new_snow_on_the_ground_cm: d.fresh_cm, snow_that_day_cm: d.snow_range, feels_like_glacier_c: d.feels_top, feels_like_village_c: d.feels_village, rain_village_mm: d.rain_mm,
    areas: list.map((r) => ({ id: r.id, place: placeOf(r.id), name: areaById(r.id)!.name, about: areaById(r.id)!.about, score: r.score, for: r.good, against: r.bad })),
    suggested: week[i],
  }));
  const body: Row = {
    model: MODEL, max_tokens: 16000, reasoning: { effort: strict ? "high" : "medium" }, usage: { include: true },
    messages: [{ role: "system", content: SYSTEM }, { role: "user", content: `Today is ${weekday(today)} ${today}. already_skied: ${before.map((x) => areaById(x)!.name).join(", ") || "nothing yet"}. Plan these days:\n${JSON.stringify(days)}` }],
    response_format: { type: "json_schema", json_schema: { name: "ski_plan", strict: true, schema: SCHEMA } },
  };
  const start = Date.now(); // a high-effort answer takes about 60 s; both tries must fit in the 150 s a function may run
  try {
    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST", signal: AbortSignal.timeout(strict ? 95000 : 42000), body: JSON.stringify(body),
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "X-Title": "Gazezet Basecamp ski plan" },
    });
    if (!res.ok) { console.error("openrouter", res.status, (await res.text().catch(() => "")).slice(0, 400)); throw new Error(`model ${res.status}`); }
    const out = await res.json(), c = out.choices?.[0] ?? {};
    generation({ name: "ski-plan", start, body, data: out, message: c.message });
    if (c.finish_reason === "length") throw new Error("model reply cut off");
    const raw = String(c.message?.content ?? ""), parsed = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
    const answers = (Array.isArray(parsed.days) ? parsed.days : []) as Row[];
    // One usable answer per day, or the reply counts as failed and is asked for again.
    const byDay = new Map(cases.map((k) => [k.d.date, answers.find((x) => String(x?.date).includes(k.d.date) && usable(k, x))]));
    const again = repeats(cases.map((k) => byDay.get(k.d.date) as Choice | undefined), week, before);
    if (again.length) console.error("ski-plan repeats", again.map((i) => `${cases[i].d.date} ${byDay.get(cases[i].d.date)!.pick}`).join(", "));
    for (const i of again) byDay.set(cases[i].d.date, undefined);
    const missing = [...byDay].filter(([, x]) => !x).map(([date]) => date);
    if (missing.length) { console.error("ski-plan unusable", missing.join(","), raw.slice(0, 3000)); if (strict) throw new Error(`unusable answer for ${missing.join(", ")}`); }
    return { byDay, missing, usage: out.usage ?? {} };
  } catch (e) { generation({ name: "ski-plan", start, body, error: (e as Error).message }); throw e; }
}

const clean = (s: unknown, max: number) => {
  const t = typeof s === "string" ? s.replace(/\s+/g, " ").trim() : "";
  return t.length <= max ? t : t.slice(0, t.lastIndexOf(" ", max - 1)).replace(/[,;:]$/, "") + "…";
};
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// Three lunch places in the area: ones not suggested yet this week first, then well rated, and at least one cheaper one.
function lunches(id: string, rest: Row[], home: Row | null, used: string[]) {
  const area = areaById(id)!;
  const near = (r: Row) => home && r.lat != null ? Math.hypot((r.lat - home.lat) * 111, (r.lng - home.lng) * 78) < 0.7 : false;
  const pool = area.lunch.length ? area.lunch.map((x) => rest.find((r) => r.id === x)).filter(Boolean) as Row[]
    : rest.filter((r) => r.zone === "village" && (r.meals ?? []).includes("lunch") && r.rating?.value && near(r));
  const worth = (r: Row) => (r.rating?.value ?? 3.5) - 2 * used.filter((x) => x === r.id).length;
  const best = [...pool].sort((a, b) => worth(b) - worth(a)), top = best.slice(0, 3);
  const cheap = (r: Row) => String(r.price ?? "").length <= 2;
  if (top.length === 3 && !top.some(cheap)) { const c = best.find(cheap); if (c) top[2] = c; }
  used.push(...top.map((r) => r.id as string));
  return top.map((r) => r.id as string);
}

// One saved day. Anything the model got wrong (an area off the list, a missing text) falls back to the rules.
function build({ d, list }: Case, m: Row | undefined, plan: Choice, rest: Row[], home: Row | null, used: string[]): Row {
  const ok = !!m;
  const { pick, alternative: alt } = ok ? m as unknown as Choice : plan, r = list.find((x) => x.id === pick)!;
  const why = ok ? (Array.isArray(m!.why) ? m!.why : []).map((x: unknown) => clean(x, 150)).filter(Boolean).slice(0, 3) : r.good.map(cap).slice(0, 3);
  const side = (id: string) => ({ id, name: areaById(id)!.name, steps: areaById(id)!.steps, lunch: lunches(id, rest, home, used) });
  return {
    pick: side(pick), alternative: side(alt), short: ok ? clean(m!.short, 220) : cap(r.good.join(", ")) + ".", why,
    alternative_when: ok ? clean(m!.alternative_when, 180) : "If the weather or the lifts don’t suit the first choice.", skip: ok ? clean(m!.skip, 180) || null : null,
    weather: { gust: d.gust_mid, gust_hi: d.gust_hi, sun_h: d.sun_h, fresh_cm: d.fresh_cm, snow: d.snow_range, feels_top: d.feels_top, t_top_min: d.t_top_min, vis_m: d.vis_m, sky: d.sky },
    confidence: d.confidence, by: ok ? "model" : "rules",
  };
}

// Made-up weather for checking the choices: { mode: "test", days: [{...}] } returns the plan and saves nothing.
const CALM: Omit<Day, "date"> = { gust_mid: 25, gust_hi: 35, gust70_pct: 0, sun_h: 8, vis_m: 30000, fresh_cm: 0, snow_mid: 0, snow_range: "0", snow10_pct: 0, feels_top: -12, feels_village: -5, t_top_min: -12, rain_mm: 0, sky: 0, confidence: "high" };

Deno.serve(async (req) => {
  if (req.method !== "POST") return reply({ error: "Use POST" }, 405);
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: allowed, error } = await db.rpc("check_alerts_cron_secret", { s: req.headers.get("x-cron-secret") ?? "" });
  if (error || allowed !== true) return reply({ error: "Not allowed" }, 401);
  const body: Row = await req.json().catch(() => ({})), key = Deno.env.get("OPENROUTER_API_KEY") ?? "";
  const rest: Row[] = ((await db.from("restaurants").select("id,data,zone")).data ?? []).map((x: Row) => ({ ...x.data, id: x.id, zone: x.zone }));

  if (body.mode === "test") {
    const cases = (body.days as Row[]).map((x) => { const d = { ...CALM, ...x } as Day; return { d, list: shortlist(d) }; });
    const week = spread(cases.map((c) => c.list)), used: string[] = [];
    const m = await traced("ski-plan", { tags: ["ski-plan", "test"] }, () => askModel(cases, week, [], addDays(cases[0].d.date, -1), key, !body.retry));
    return reply({ days: cases.map((c, i) => ({ date: c.d.date, suggested: week[i], list: c.list.map((r) => `${r.id} ${r.score}`), ...build(c, m.byDay.get(c.d.date), week[i], rest, null, used) })), usage: m.usage });
  }

  const today = paris().slice(0, 10), hour = +paris().slice(11, 13), results: Row[] = [];
  const fc = await forecast();
  for (const trip of (await db.from("trips").select("id,start_date,end_date,resort")).data ?? []) {
    // Arrival and departure aren't ski days. Today's plan is settled by 10:00, so it doesn't change under people's skis.
    const cases: Case[] = [];
    for (let day = addDays(trip.start_date, 1); day < trip.end_date; day = addDays(day, 1)) {
      if (day < today || (day === today && hour >= 10)) continue;
      const d = dayFacts(fc, day, WXB.range);
      if (d) cases.push({ d, list: shortlist(d) });
    }
    if (!cases.length) { results.push({ trip: trip.id, summary: "no ski days to plan" }); continue; }
    const saved = new Map(((await db.from("ski_plan").select("day,plan").eq("trip_id", trip.id)).data ?? []).map((x: Row) => [x.day as string, x.plan as Row]));
    const before = [...saved].filter(([day]) => day < cases[0].d.date).map(([, v]) => v.pick?.id).filter((x) => areaById(x));
    const week = spread(cases.map((c) => c.list), before, cases.map((c) => saved.get(c.d.date)?.pick?.id));
    const last = (await db.from("ski_plan_runs").select("fingerprint").eq("trip_id", trip.id).eq("used_model", true).is("error", null).order("ran_at", { ascending: false }).limit(1)).data?.[0];
    const log: Row = { trip_id: trip.id, fingerprint: fingerprint(cases), used_model: false };
    const same = !body.force && last?.fingerprint === log.fingerprint && cases.every((c) => saved.get(c.d.date)?.by === "model");
    if (!same) {
      await traced("ski-plan", { tags: ["ski-plan"], metadata: { trip: trip.id } }, async () => {
        let byDay = new Map<string, Row | undefined>();
        log.used_model = true;
        try {
          if (!key) throw new Error("OPENROUTER_API_KEY secret is missing");
          const m = await askModel(cases, week, before, today, key, true).catch(() => askModel(cases, week, before, today, key, false)); // one more try
          byDay = m.byDay; if (m.missing.length) log.error = `rules used for ${m.missing.join(", ")}`;
          log.cost_usd = m.usage.cost ?? null;
          log.tokens = { in: m.usage.prompt_tokens, out: m.usage.completion_tokens, thinking: m.usage.completion_tokens_details?.reasoning_tokens ?? null };
        } catch (e) { console.error("ski-plan", e); log.error = (e as Error).message; }
        const used: string[] = [], plan = spread(cases.map((c) => c.list), before, [], cases.map((c) => byDay.get(c.d.date)?.pick));
        const rows = cases.map((c, i) => ({ trip_id: trip.id, day: c.d.date, plan: build(c, byDay.get(c.d.date), plan[i], rest, trip.resort, used), updated_at: new Date().toISOString() }));
        const up = await db.from("ski_plan").upsert(rows);
        if (up.error) { console.error("save", up.error); log.error = "save: " + up.error.message; }
        return { days: rows.map((r) => ({ day: r.day, pick: r.plan.pick.id, alternative: r.plan.alternative.id, by: r.plan.by })), error: log.error };
      });
    }
    await db.from("ski_plan_runs").insert(log);
    results.push(log);
  }
  return reply({ ok: true, results });
});
