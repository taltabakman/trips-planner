// Mountain alerts agent. Runs every hour (pg_cron) and on "Check now" from the page.
// It reads the Open-Meteo forecast for Tignes / Val d'Isère and the trip plan, then a model decides
// which alerts to post, update or clear on the board (table trip_alerts). Members can only read alerts;
// this function writes them with the service role. The OpenRouter key stays in the function's secrets.
import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2.45.4";

const MODEL = Deno.env.get("ALERTS_MODEL") ?? "anthropic/claude-sonnet-5.5";
const ALLOWED_ORIGINS = ["https://trips-planner-wxvz.netlify.app", "http://localhost:8130", "http://127.0.0.1:8130"];
const VERCEL_ORIGIN = /^https:\/\/trips-planner[a-z0-9-]*\.vercel\.app$/;
const MAX_ROUNDS = 8;
const MANUAL_GAP_MIN = 10; // "Check now" reuses a model run newer than this
const REUSE_HOURS = 6; // when nothing changed, the model is asked again at most this often
const TZ = "Europe/Paris";

const SPOTS = [
  { id: "village", name: "Tignes le Lac / Val Claret (2,100 m)", lat: 45.4687, lng: 6.9065, elev: 2100 },
  { id: "summit", name: "Grande Motte glacier (3,000 m)", lat: 45.4275, lng: 6.9002, elev: 3000 },
  { id: "val_disere", name: "Val d'Isère village (1,850 m)", lat: 45.4486, lng: 6.9797, elev: 1850 },
];

function cors(req: Request) {
  const o = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(o) || VERCEL_ORIGIN.test(o) ? o : ALLOWED_ORIGINS[0],
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-cron-secret",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}
const json = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });

type Row = Record<string, any>;
const r1 = (x: number | null | undefined) => (x == null ? null : Math.round(x * 10) / 10);
const r0 = (x: number | null | undefined) => (x == null ? null : Math.round(x));
const localNow = () => new Date().toLocaleString("en-GB", { timeZone: TZ, weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const localDate = (d = new Date()) => d.toLocaleDateString("en-CA", { timeZone: TZ });
const WMO: Record<number, string> = {
  0: "clear", 1: "mostly clear", 2: "partly cloudy", 3: "overcast", 45: "fog", 48: "rime fog", 51: "light drizzle", 53: "drizzle", 55: "heavy drizzle",
  61: "light rain", 63: "rain", 65: "heavy rain", 66: "freezing rain", 67: "heavy freezing rain", 71: "light snow", 73: "snow", 75: "heavy snow", 77: "snow grains",
  80: "rain showers", 81: "rain showers", 82: "violent rain showers", 85: "snow showers", 86: "heavy snow showers", 95: "thunderstorm", 96: "thunderstorm with hail", 99: "thunderstorm with hail",
};

// Lock-screen notifications go out through the push function; a failure there never fails the run.
async function notifyPhones(url: string, tripId: string, alerts: Row[]) {
  try {
    const res = await fetch(`${url}/functions/v1/push`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}` },
      body: JSON.stringify({ action: "alert", trip_id: tripId, alerts }),
    });
    if (!res.ok) console.error("push", res.status, (await res.text()).slice(0, 200));
  } catch (e) { console.error("push", e); }
}

// ---------- data ----------
async function fetchForecast() {
  const p = new URLSearchParams({
    latitude: SPOTS.map((s) => s.lat).join(","), longitude: SPOTS.map((s) => s.lng).join(","), elevation: SPOTS.map((s) => s.elev).join(","),
    hourly: "temperature_2m,apparent_temperature,snowfall,precipitation,rain,wind_speed_10m,wind_gusts_10m,visibility,cloud_cover,freezing_level_height,weather_code,snow_depth",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_min,snowfall_sum,rain_sum,wind_gusts_10m_max,sunshine_duration,uv_index_max",
    timezone: TZ, forecast_days: "16", past_days: "7",
  });
  const res = await fetch("https://api.open-meteo.com/v1/forecast?" + p);
  if (!res.ok) throw new Error(`forecast ${res.status}`);
  const data = await res.json();
  const arr = Array.isArray(data) ? data : [data];
  return Object.fromEntries(SPOTS.map((s, i) => [s.id, arr[i]])) as Record<string, Row>;
}

function dailyRows(f: Row, from: string, to: string) {
  const d = f.daily, out: Row[] = [];
  d.time.forEach((t: string, i: number) => {
    if (t < from || t > to) return;
    out.push({
      date: t, sky: WMO[d.weather_code[i]] ?? String(d.weather_code[i]), t_min: r0(d.temperature_2m_min[i]), t_max: r0(d.temperature_2m_max[i]),
      feels_min: r0(d.apparent_temperature_min[i]), snow_cm: r1(d.snowfall_sum[i]), rain_mm: r1(d.rain_sum[i]), gust_max_kmh: r0(d.wind_gusts_10m_max[i]),
      sun_h: r1((d.sunshine_duration[i] ?? 0) / 3600), uv: r1(d.uv_index_max[i]),
    });
  });
  return out;
}
function blockRows(f: Row, from: string, to: string) {
  // 3-hour blocks between 06:00 and 21:00 local, which is what matters for skiing and going out.
  const h = f.hourly, out: Row[] = [];
  for (let i = 0; i < h.time.length; i += 3) {
    const t: string = h.time[i], day = t.slice(0, 10), hr = +t.slice(11, 13);
    if (day < from || day > to || hr < 6 || hr > 21) continue;
    const sl = (k: string) => h[k].slice(i, i + 3).filter((x: any) => x != null);
    const sum = (k: string) => r1(sl(k).reduce((a: number, b: number) => a + b, 0));
    const max = (k: string) => r0(Math.max(...sl(k)));
    const min = (k: string) => r0(Math.min(...sl(k)));
    out.push({
      at: t.replace("T", " "), sky: WMO[h.weather_code[i]] ?? String(h.weather_code[i]), temp: r0(h.temperature_2m[i]), feels: min("apparent_temperature"),
      snow_cm: sum("snowfall"), rain_mm: sum("rain"), wind_kmh: max("wind_speed_10m"), gust_kmh: max("wind_gusts_10m"),
      visibility_m: min("visibility"), cloud_pct: max("cloud_cover"), freezing_level_m: r0(h.freezing_level_height[i]),
    });
  }
  return out;
}
function snowSummary(fc: Record<string, Row>) {
  const today = localDate();
  return Object.fromEntries(SPOTS.map((s) => {
    const d = fc[s.id].daily, h = fc[s.id].hourly;
    const past = d.time.map((t: string, i: number) => (t < today ? d.snowfall_sum[i] ?? 0 : 0)).reduce((a: number, b: number) => a + b, 0);
    const next3 = d.time.map((t: string, i: number) => (t >= today && i < d.time.indexOf(today) + 3 ? d.snowfall_sum[i] ?? 0 : 0)).reduce((a: number, b: number) => a + b, 0);
    const hr = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" }).format(new Date()).slice(0, 2);
    const nowIdx = h.time.indexOf(`${today}T${hr}:00`);
    return [s.id, { where: s.name, fresh_snow_last_7_days_cm: r0(past), forecast_snow_next_3_days_cm: r0(next3), modelled_snow_depth_cm: r0((h.snow_depth[nowIdx >= 0 ? nowIdx : 0] ?? 0) * 100) }];
  }));
}

// What the model sees changes only when these rounded numbers change, so an unchanged hour skips the model.
async function fingerprint(fc: Record<string, Row>, plan: Row[], alerts: Row[]) {
  const today = localDate();
  const parts = SPOTS.map((s) => dailyRows(fc[s.id], today, "9999").slice(0, 10)
    .map((d) => [d.date, Math.round((d.snow_cm ?? 0) / 3), Math.round((d.gust_max_kmh ?? 0) / 15), Math.round((d.feels_min ?? 0) / 4), d.sky].join(":")).join("|"));
  const raw = [today, ...parts, plan.map((p) => `${p.night}${p.meal}${p.restaurant_id}`).join(","), alerts.map((a) => a.key).sort().join(",")].join("#");
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  return Array.from(new Uint8Array(h)).slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------- agent ----------
interface Ctx { db: SupabaseClient; trip: Row; fc: Record<string, Row>; plan: Row[]; rest: Map<string, Row>; active: Row[]; posted: number; cleared: number; notes: string[]; push: Row[] }
const SEV_RANK: Record<string, number> = { info: 0, heads_up: 1, warning: 2 };

const TOOLS = [
  { name: "get_snow_summary", description: "Fresh snow over the last 7 days, forecast snow for the next 3 days, and modelled snow depth at each spot.", parameters: { type: "object", properties: {} } },
  {
    name: "get_forecast", description: "Forecast for one spot (village 2,100 m, summit 3,000 m glacier, val_disere 1,850 m). 'daily' covers up to 16 days ahead; 'blocks' gives 3-hour blocks 06:00–21:00 local for up to 4 days. Temperatures °C, snow cm, gusts km/h, visibility m.",
    parameters: { type: "object", properties: { spot: { type: "string", enum: SPOTS.map((s) => s.id) }, resolution: { type: "string", enum: ["daily", "blocks"] }, from_date: { type: "string", description: "YYYY-MM-DD" }, to_date: { type: "string", description: "YYYY-MM-DD" } }, required: ["spot", "resolution", "from_date", "to_date"] },
  },
  { name: "get_trip_plan", description: "The group's planned lunches and dinners between two dates, with restaurant zone (village or slope), area and altitude.", parameters: { type: "object", properties: { from_date: { type: "string" }, to_date: { type: "string" } }, required: ["from_date", "to_date"] } },
  {
    name: "post_alert", description: "Create an alert, or replace the alert with the same key. Reuse the key of an existing alert when it is about the same event, so it updates instead of duplicating.",
    parameters: {
      type: "object", properties: {
        key: { type: "string", description: "Stable id, e.g. 'storm-2027-01-04', 'wind-today', 'snowpack', 'travel-arrival'" },
        severity: { type: "string", enum: ["info", "heads_up", "warning"] },
        category: { type: "string", enum: ["snow", "wind", "cold", "sun", "visibility", "avalanche", "travel", "plan", "other"] },
        title: { type: "string", description: "Max 90 chars, plain and specific, e.g. 'Snow storm Monday: 35 cm in the village'" },
        body: { type: "string", description: "1–3 short sentences, max 600 chars: what, when, where, and what to do about it" },
        valid_until: { type: "string", description: "ISO time when the alert stops mattering, e.g. 2027-01-04T21:00:00+01:00" },
      }, required: ["key", "severity", "category", "title", "body", "valid_until"],
    },
  },
  { name: "clear_alert", description: "Take an alert off the board when it no longer applies (forecast changed or it is over).", parameters: { type: "object", properties: { key: { type: "string" }, reason: { type: "string" } }, required: ["key"] } },
];

async function runTool(ctx: Ctx, name: string, a: Row): Promise<unknown> {
  if (name === "get_snow_summary") return snowSummary(ctx.fc);
  if (name === "get_forecast") {
    const f = ctx.fc[a.spot]; if (!f) throw new Error(`Unknown spot ${a.spot}`);
    const rows = a.resolution === "blocks" ? blockRows(f, a.from_date, a.to_date).slice(0, 24) : dailyRows(f, a.from_date, a.to_date);
    return { spot: SPOTS.find((s) => s.id === a.spot)!.name, rows };
  }
  if (name === "get_trip_plan") {
    return ctx.plan.filter((p) => p.night >= a.from_date && p.night <= a.to_date).map((p) => {
      const r = ctx.rest.get(p.restaurant_id) ?? {};
      return { date: p.night, meal: p.meal, restaurant: r.name ?? p.restaurant_id, zone: r.zone, area: r.zone === "slope" ? `${r.side ?? ""} ${r.sector ?? ""}`.trim() : r.village, altitude_m: r.altitude_m ?? null, booked: p.booked };
    });
  }
  if (name === "post_alert") {
    const key = String(a.key ?? "").trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").slice(0, 80);
    if (!key) throw new Error("key is required");
    const until = a.valid_until ? new Date(a.valid_until) : null;
    if (until && isNaN(+until)) throw new Error("valid_until must be an ISO date-time");
    const row = {
      trip_id: ctx.trip.id, key, severity: a.severity, category: a.category,
      title: String(a.title ?? "").trim().slice(0, 100), body: String(a.body ?? "").trim().slice(0, 700),
      valid_until: until?.toISOString() ?? null, active: true, updated_at: new Date().toISOString(),
    };
    const { error } = await ctx.db.from("trip_alerts").upsert(row, { onConflict: "trip_id,key" });
    if (error) throw new Error(error.message);
    ctx.posted++; ctx.notes.push(`posted ${key}`);
    // Notify phones only for a new heads-up/warning or a raised severity, never for a re-post of the same alert.
    const prev = ctx.active.find((x) => x.key === key);
    if ((SEV_RANK[row.severity] ?? 0) >= 1 && (!prev || (SEV_RANK[row.severity] ?? 0) > (SEV_RANK[prev.severity] ?? 0))) {
      ctx.push = ctx.push.filter((x) => x.key !== key).concat({ key, severity: row.severity, title: row.title, body: row.body });
    }
    return { ok: true, key };
  }
  if (name === "clear_alert") {
    const { data, error } = await ctx.db.from("trip_alerts").update({ active: false, updated_at: new Date().toISOString() })
      .eq("trip_id", ctx.trip.id).eq("key", a.key).eq("active", true).select("key");
    if (error) throw new Error(error.message);
    if (data?.length) { ctx.cleared++; ctx.notes.push(`cleared ${a.key}`); }
    return { ok: true, cleared: data?.length ? a.key : null };
  }
  throw new Error(`Unknown tool ${name}`);
}

function systemPrompt(ctx: Ctx) {
  const t = ctx.trip, today = localDate();
  const daysTo = Math.round((Date.parse(t.start_date) - Date.parse(today)) / 864e5);
  const phase = daysTo > 0 ? `The trip starts in ${daysTo} days.` : today <= t.end_date ? "The group is in the resort now." : "The trip is over.";
  const horizon = localDate(new Date(Date.now() + 15 * 864e5));
  return `You run the mountain alerts board for a group ski trip to Tignes (Tignes / Val d'Isère ski area, France), ${t.start_date} to ${t.end_date}, staying at ${t.resort?.name ?? "Val Claret"}. It is now ${localNow()} (Paris). ${phase} Forecast data reaches ${horizon}.

You are woken every hour. Look at the data with your tools, then keep the board accurate: post new alerts, update existing ones (same key), and clear ones that no longer apply. Then reply with one short line saying what you did. Doing nothing is a fine outcome when nothing changed.

Active alerts now:
${ctx.active.length ? ctx.active.map((a) => `- [${a.key}] ${a.severity}/${a.category}: ${a.title} (until ${a.valid_until ?? "open"})`).join("\n") : "- none"}

What deserves an alert (use judgement; these are guides, not hard rules):
- Snow storm / heavy snow: ≥ 20 cm in 24 h in the village → warning; 10–20 cm → heads_up ("powder day tomorrow"). Mention road conditions on arrival/departure days.
- Wind: summit gusts ≥ 70 km/h → heads_up that upper lifts (Grande Motte, Aiguille Percée, Solaise / Bellevarde tops) may close; ≥ 90 km/h → warning.
- Cold: feels-like ≤ −20 °C on the slopes during ski hours → heads_up; ≤ −28 °C → warning.
- Visibility: fog or snowfall with visibility < 500 m in ski hours → heads_up (flat light, stick to tree-lined runs lower down).
- Bluebird day after fresh snow, or strong sun / high UV → info.
- Rain in the village (freezing level above 2,100 m) → heads_up.
- Avalanche risk: after ≥ 40 cm of new snow or strong wind loading, post a heads_up to check the official bulletin (Météo-France BERA) before going off-piste. Never state a risk level yourself.
- Plan clashes: if a planned slope lunch falls on a day with high wind, whiteout or a storm, post a "plan" heads_up naming the restaurant and suggesting they keep a village fallback.
- Before the trip: keep at most one "snowpack" info alert about how the season's snow is building (fresh snow last 7 days, depth), refreshed when it changes meaningfully. Once the arrival day (${t.start_date}) is within the forecast range, keep a "travel-arrival" alert about the drive up (snow chains / winter tyres on the D902 if snow is forecast). Do the same for departure on ${t.end_date}.
- After the trip is over, clear everything.

Style: English, concrete numbers with units, days as "Mon 4 Jan", times in local time. Titles ≤ 90 chars. Bodies 1–3 sentences with what to do. Say "may" or "likely" for lift closures; you do not have lift or bulletin data. Keep the board short: at most about 6 active alerts, merge related ones. Set valid_until to when the event ends. Use stable keys based on date and topic.`;
}

async function callModel(key: string, messages: Row[]) {
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "HTTP-Referer": ALLOWED_ORIGINS[0], "X-Title": "Tignes Table Planner alerts" },
    body: JSON.stringify({ model: MODEL, messages, tools: TOOLS.map((t) => ({ type: "function", function: t })), max_tokens: 1500, temperature: 0.2 }),
  });
  if (!res.ok) { console.error("openrouter", res.status, (await res.text().catch(() => "")).slice(0, 400)); throw new Error(`model ${res.status}`); }
  const out = await res.json();
  return out.choices?.[0]?.message ?? {};
}

async function runAgent(ctx: Ctx, key: string) {
  const messages: Row[] = [{ role: "system", content: systemPrompt(ctx) }, { role: "user", content: "Hourly check. Review the conditions and update the board." }];
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const msg = await callModel(key, messages);
    const calls = msg.tool_calls ?? [];
    messages.push({ role: "assistant", content: msg.content ?? "", ...(calls.length ? { tool_calls: calls } : {}) });
    if (!calls.length) return String(msg.content ?? "").trim().slice(0, 500);
    for (const c of calls) {
      let result: unknown;
      try { result = await runTool(ctx, c.function?.name, JSON.parse(c.function?.arguments || "{}")); }
      catch (e) { result = { error: (e as Error).message }; }
      messages.push({ role: "tool", tool_call_id: c.id, content: JSON.stringify(result).slice(0, 12000) });
    }
  }
  return "Stopped after the maximum number of steps.";
}

// ---------- entry ----------
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "Use POST" }, 405);
  const url = Deno.env.get("SUPABASE_URL")!;
  const db = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  let trigger: "cron" | "manual";
  let tripId: string | null = null;

  // The hourly job proves itself with a secret kept in the database vault; the page uses the member's sign-in.
  const cronSecret = req.headers.get("x-cron-secret");
  if (cronSecret) {
    const { data: ok, error } = await db.rpc("check_alerts_cron_secret", { s: cronSecret });
    if (error || ok !== true) return json(req, { error: "Not allowed" }, 401);
    trigger = "cron";
  } else {
    const auth = req.headers.get("Authorization") ?? "";
    const user = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
    const { data: u } = await user.auth.getUser(auth.replace(/^Bearer\s+/i, ""));
    if (!u?.user) return json(req, { error: "Please sign in again." }, 401);
    const t = await user.from("trips").select("id").order("start_date").limit(1);
    if (t.error || !t.data?.length) return json(req, { error: "You aren't on this trip's list." }, 403);
    tripId = t.data[0].id; trigger = "manual";
  }

  const tq = db.from("trips").select("id,name,start_date,end_date,resort").order("start_date");
  const trips = (await (tripId ? tq.eq("id", tripId) : tq)).data ?? [];
  const results: Row[] = [];
  for (const trip of trips) {
    const log: Row = { trip_id: trip.id, trigger, used_model: false, posted: 0, cleared: 0 };
    try {
      const today = localDate();
      // Expired alerts come off the board without asking the model.
      const exp = await db.from("trip_alerts").update({ active: false, updated_at: new Date().toISOString() })
        .eq("trip_id", trip.id).eq("active", true).lt("valid_until", new Date().toISOString()).select("key");
      log.cleared += exp.data?.length ?? 0;
      if (today > localDate(new Date(Date.parse(trip.end_date) + 2 * 864e5))) { log.summary = "Trip is over; nothing to watch."; results.push(log); await db.from("alert_runs").insert(log); continue; }

      const [fc, plan, rest, active, last] = await Promise.all([
        fetchForecast(),
        db.from("plan_nights").select("night,meal,restaurant_id,booked").eq("trip_id", trip.id).then((r) => r.data ?? []),
        db.from("restaurants").select("id,data,zone").then((r) => new Map((r.data ?? []).map((x: Row) => [x.id, { ...x.data, zone: x.zone }]))),
        db.from("trip_alerts").select("key,severity,category,title,valid_until").eq("trip_id", trip.id).eq("active", true).then((r) => r.data ?? []),
        db.from("alert_runs").select("ran_at,fingerprint").eq("trip_id", trip.id).eq("used_model", true).order("ran_at", { ascending: false }).limit(1).then((r) => r.data?.[0]),
      ]);
      log.fingerprint = await fingerprint(fc, plan, active);
      const ageMin = last ? (Date.now() - Date.parse(last.ran_at)) / 6e4 : Infinity;
      const unchanged = last?.fingerprint === log.fingerprint && ageMin < REUSE_HOURS * 60;
      if ((trigger === "cron" && unchanged) || (trigger === "manual" && ageMin < MANUAL_GAP_MIN)) {
        log.summary = unchanged ? "No change in the forecast or plan since the last check." : "Checked a few minutes ago.";
      } else {
        const key = Deno.env.get("OPENROUTER_API_KEY");
        if (!key) throw new Error("OPENROUTER_API_KEY secret is missing");
        const ctx: Ctx = { db, trip, fc, plan, rest, active, posted: 0, cleared: 0, notes: [], push: [] };
        log.used_model = true;
        log.summary = (await runAgent(ctx, key)) || ctx.notes.join(", ") || "No changes.";
        log.posted = ctx.posted; log.cleared += ctx.cleared;
        if (ctx.push.length) await notifyPhones(url, trip.id, ctx.push);
      }
    } catch (e) {
      console.error("site-alerts", trip.id, e);
      log.error = String((e as Error).message ?? e).slice(0, 300);
    }
    await db.from("alert_runs").insert(log);
    results.push(log);
  }
  return json(req, { ok: true, runs: results.map(({ trip_id, ...r }) => r) });
});
