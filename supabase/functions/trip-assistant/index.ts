// Trip assistant: a chat agent that reads and edits the trip plan for a signed-in trip member.
// Every database call runs with the caller's own token, so the row-level security rules apply.
// The OpenRouter key lives only in this function's secrets (OPENROUTER_API_KEY), never in the page.
import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2.45.4";
import "../_shared/blend.js"; // sets globalThis.WXB; the same file the page and the alerts use
import { areaById, AREAS, byBus, groupOf, side } from "../ski-plan/areas.ts";
import { generation, span, traced, withUsage } from "../_shared/trace.ts";

const MODEL = Deno.env.get("ASSISTANT_MODEL") ?? "anthropic/claude-sonnet-5.5";
const ALLOWED_ORIGINS = ["https://trips-planner-wxvz.netlify.app", "http://localhost:8130", "http://127.0.0.1:8130"];
// Vercel production and preview addresses for this project (trips-planner*.vercel.app).
const VERCEL_ORIGIN = /^https:\/\/trips-planner[a-z0-9-]*\.vercel\.app$/;
const MAX_ROUNDS = 8, MAX_HISTORY = 16, MAX_CHARS = 2000;
// The model thinks before it answers and that counts towards max_tokens; a low limit cuts the answer off.
const MAX_TOKENS = 8000;
const WALK_KMH = 4.2, ROUTE = 1.3;

function cors(req: Request) {
  const o = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(o) || VERCEL_ORIGIN.test(o) ? o : ALLOWED_ORIGINS[0],
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}
const json = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });

type Row = Record<string, any>;
const WXB = (globalThis as any).WXB;
class ModelError extends Error { status: number; constructor(status: number) { super(`model ${status}`); this.status = status; } }
const TOOL_LABEL: Record<string, string> = {
  get_trip_overview: "Reading the plan", get_ski_plan: "Reading the ski plan", change_ski_day: "Changing the ski plan", reset_ski_day: "Changing the ski plan", search_restaurants: "Searching restaurants", get_restaurant: "Looking up the restaurant",
  set_meal: "Updating the plan", update_status: "Updating booking ticks", set_favourite: "Updating favourites",
  get_packing_list: "Checking your packing list", set_packed: "Updating your packing list",
  add_packing_item: "Updating your packing list", remove_packing_item: "Updating your packing list",
  get_weather: "Checking the forecast",
};
interface Ctx { sb: SupabaseClient; trip: Row; rest: Row[]; byId: Map<string, Row>; email: string; changed: boolean; wx?: Row }

function hav(a: number, b: number, c: number, d: number) {
  const r = Math.PI / 180, dl = (c - a) * r, dn = (d - b) * r;
  const x = Math.sin(dl / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(dn / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(x));
}
function walkMin(ctx: Ctx, r: Row) {
  const s = ctx.trip.resort;
  if (r.zone !== "village" || !s || r.lat == null) return null;
  return Math.max(1, Math.round(hav(s.lat, s.lng, r.lat, r.lng) * ROUTE / WALK_KMH * 60));
}
const days = (t: Row) => {
  const out: string[] = []; const d0 = new Date(t.start_date + "T00:00:00Z"), d1 = new Date(t.end_date + "T00:00:00Z");
  for (let d = d0; d <= d1; d = new Date(d.getTime() + 864e5)) out.push(d.toISOString().slice(0, 10));
  return out;
};
const dayLabel = (iso: string) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const serves = (r: Row, meal: string) => !r.meals?.length || r.meals.includes(meal);

async function loadPlan(ctx: Ctx) {
  const [p, f] = await Promise.all([
    ctx.sb.from("plan_nights").select("night,meal,restaurant_id,booked,pending,card_given,note,res_time,updated_at").eq("trip_id", ctx.trip.id),
    ctx.sb.from("favourites").select("restaurant_id").eq("trip_id", ctx.trip.id),
  ]);
  if (p.error) throw p.error; if (f.error) throw f.error;
  return { plan: p.data as Row[], favs: new Set((f.data as Row[]).map((x) => x.restaurant_id)) };
}

function brief(ctx: Ctx, r: Row, plan: Row[], favs: Set<string>) {
  const inPlan = plan.filter((p) => p.restaurant_id === r.id).map((p) => `${p.night} ${p.meal}`);
  return {
    id: r.id, name: r.name, zone: r.zone,
    where: r.zone === "slope" ? `${r.side} · ${r.sector ?? ""}`.trim() : r.village,
    type: r.type ?? null, cuisine: r.cuisine, price: r.price, meals: r.meals,
    rating: r.rating ? `${r.rating.value} (${r.rating.count ?? "?"} ${r.rating.source ?? ""})` : null,
    rank: r.rank ?? null, walk_min: walkMin(ctx, r), altitude_m: r.altitude_m ?? null,
    booking: r.booking_url ? "online" : r.phone ? "phone" : "walk-in", book_ahead: !!r.book_ahead,
    in_plan: inPlan, favourite: favs.has(r.id), check_open: r.confidence === "low",
  };
}

const TOOLS = [
  { name: "get_trip_overview", description: "Trip dates, resort, walking limit, members, and the full dinner plan with booking status and favourites. Call this first for any question about the plan.", parameters: { type: "object", properties: {} } },
  { name: "get_ski_plan", description: "The app's ski plan: for each ski day the suggested area with its route, an alternative, the reasons, the forecast behind it and lunch ideas nearby. Checked against the forecast every 6 hours and rewritten only when the weather changes. Each day also has its options with what speaks for and against them that day. all_areas lists every area id. Use it for 'where should we ski' and 'where to have lunch' questions, and before any change.", parameters: { type: "object", properties: {} } },
  {
    name: "change_ski_day", description: "Change where the group skis on one day of the shared ski plan, or only its alternative or lunch ideas. The app fills in the route and lunch ideas for the area. The day then stays as set, also when the forecast changes, until reset_ski_day. To swap two days, call it once for each. The result lists warnings to pass on.",
    parameters: { type: "object", properties: {
      date: { type: "string", description: "YYYY-MM-DD, a ski day" }, area: { type: "string", enum: AREAS.map((a) => a.id), description: "Where to ski; give the current one to change only the rest" },
      alternative: { type: "string", enum: AREAS.map((a) => a.id), description: "Leave out to let the app choose: the old pick, or the old alternative" },
      reason: { type: "string", description: "Shown to everyone: one or two short, plain sentences (max 170 characters) on why this place, from the forecast, the area's description or what the person said. No lift status." },
      alternative_when: { type: "string", description: "One short sentence: when to take the alternative (max 140 characters)" },
      lunch: { type: "array", items: { type: "string" }, description: "Only if the person asks for certain places: 1 to 3 restaurant ids" },
    }, required: ["date", "area", "reason"] },
  },
  { name: "reset_ski_day", description: "Undo the group's change on one ski day and go back to the automatic plan, which follows the forecast again.", parameters: { type: "object", properties: { date: { type: "string" } }, required: ["date"] } },
  {
    name: "search_restaurants", description: "Search the 85 restaurants (zone 'village' = in Tignes villages with walking time from the resort; zone 'slope' = mountain restaurants/bars in Tignes and Val d'Isère). Returns compact rows ranked by the chosen sort.",
    parameters: {
      type: "object", properties: {
        zone: { type: "string", enum: ["village", "slope", "any"] },
        text: { type: "string", description: "Free text matched against name, cuisine, description, dishes, sector, access" },
        side: { type: "string", enum: ["Tignes", "Val d'Isère"], description: "Slope venues only" },
        meal: { type: "string", enum: ["lunch", "apres", "dinner"] },
        min_rating: { type: "number" }, max_walk_min: { type: "integer" },
        price: { type: "array", items: { type: "string", enum: ["€", "€€", "€€€", "€€€€"] } },
        online_booking: { type: "boolean" }, favourites_only: { type: "boolean" },
        in_plan: { type: "boolean", description: "true = only planned ones, false = only not planned" },
        sort: { type: "string", enum: ["rating", "walk", "altitude", "price", "name"] },
        limit: { type: "integer", description: "Default 10, max 40" },
      },
    },
  },
  { name: "get_restaurant", description: "Full details for one restaurant: description, signature dishes, hours, access on skis, booking link, phone, notes, rating source.", parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  {
    name: "set_meal", description: "Put a restaurant on a day's dinner (replacing what is there and resetting its booking ticks), or clear the slot with restaurant_id null. Dinners exist from the first day to the night before departure. Lunches aren't planned or booked.",
    parameters: { type: "object", properties: { date: { type: "string", description: "YYYY-MM-DD" }, meal: { type: "string", enum: ["dinner"] }, restaurant_id: { type: ["string", "null"] } }, required: ["date", "meal", "restaurant_id"] },
  },
  {
    name: "update_status", description: "Change the ticks on a planned meal. booked and pending are exclusive: setting one true clears the other. card_given marks that the restaurant holds a credit card as guarantee (only a yes/no, never card details). note is the group's free-text comment on the meal (table, who booked, deposit; max 500 chars, empty string clears it); never put card or payment details in it. time is the reservation time as HH:MM (Paris time), empty string clears it.",
    parameters: { type: "object", properties: { date: { type: "string" }, meal: { type: "string", enum: ["dinner"] }, booked: { type: "boolean" }, pending: { type: "boolean" }, card_given: { type: "boolean" }, note: { type: "string" }, time: { type: "string" } }, required: ["date", "meal"] },
  },
  {
    name: "get_packing_list", description: "The signed-in person's OWN packing list (private to them; each member has a different list). Returns items grouped by category with packed yes/no and counts. Use for 'what haven't I packed', 'did I pack X', 'how much is left'.",
    parameters: { type: "object", properties: { status: { type: "string", enum: ["unpacked", "packed", "all"], description: "Default 'all'" }, category: { type: "string", description: "Optional: only this category (case-insensitive)" } } },
  },
  {
    name: "set_packed", description: "Tick or untick items on the person's own packing list. items are item ids from get_packing_list, or exact item names.",
    parameters: { type: "object", properties: { items: { type: "array", items: { type: "string" } }, packed: { type: "boolean" } }, required: ["items", "packed"] },
  },
  {
    name: "add_packing_item", description: "Add an item to the person's own packing list, in an existing category or a new one.",
    parameters: { type: "object", properties: { category: { type: "string" }, name: { type: "string" } }, required: ["category", "name"] },
  },
  {
    name: "remove_packing_item", description: "Remove items from the person's own packing list. Only when the person asks to remove them. items are ids or exact names.",
    parameters: { type: "object", properties: { items: { type: "array", items: { type: "string" } } }, required: ["items"] },
  },
  { name: "set_favourite", description: "Add or remove a shared favourite.", parameters: { type: "object", properties: { restaurant_id: { type: "string" }, favourite: { type: "boolean" } }, required: ["restaurant_id", "favourite"] } },
  {
    name: "get_weather", description: "Mountain weather from Open-Meteo for Tignes village (2,100 m), the Grande Motte glacier (3,000 m) and Val d'Isère (1,850 m): conditions now, fresh snow and snow depth, and a daily forecast (up to 16 days ahead). Set hours=true for 3-hour blocks (06:00–21:00, at most 2 days). Dates beyond the forecast come back with the typical weather for those dates over recent winters.",
    parameters: {
      type: "object", properties: {
        spot: { type: "string", enum: ["village", "summit", "val_disere", "all"], description: "Default 'all'" },
        from_date: { type: "string", description: "YYYY-MM-DD, default today" }, to_date: { type: "string", description: "YYYY-MM-DD, default today + 6 days" },
        hours: { type: "boolean", description: "Include 3-hour blocks (keep the range to 1–2 days)" },
      },
    },
  },
].map((t) => ({ type: "function", function: t }));

// ---------- weather (Open-Meteo, no key) ----------
const WX_TZ = "Europe/Paris";
const WX_SPOTS = [
  { id: "village", name: "Tignes village (2,100 m)", lat: 45.4687, lng: 6.9065, elev: 2100 },
  { id: "summit", name: "Grande Motte glacier (3,000 m)", lat: 45.4275, lng: 6.9002, elev: 3000 },
  { id: "val_disere", name: "Val d'Isère village (1,850 m)", lat: 45.4486, lng: 6.9797, elev: 1850 },
];
const WMO: Record<number, string> = {
  0: "clear", 1: "mostly clear", 2: "partly cloudy", 3: "overcast", 45: "fog", 48: "freezing fog", 51: "light drizzle", 53: "drizzle", 55: "heavy drizzle", 56: "freezing drizzle", 57: "freezing drizzle",
  61: "light rain", 63: "rain", 65: "heavy rain", 66: "freezing rain", 67: "freezing rain", 71: "light snow", 73: "snow", 75: "heavy snow", 77: "snow grains",
  80: "showers", 81: "showers", 82: "heavy showers", 85: "snow showers", 86: "heavy snow showers", 95: "thunderstorm", 96: "thunderstorm with hail", 99: "thunderstorm with hail",
};
const wr = (x: number | null | undefined, d = 0) => (x == null ? null : Math.round(x * 10 ** d) / 10 ** d);
const wxToday = () => new Date().toLocaleDateString("en-CA", { timeZone: WX_TZ });
const wxCoords = () => ({ latitude: WX_SPOTS.map((s) => s.lat).join(","), longitude: WX_SPOTS.map((s) => s.lng).join(","), elevation: WX_SPOTS.map((s) => s.elev).join(",") });
async function loadWeather(ctx: Ctx) {
  if (ctx.wx) return ctx.wx;
  const p = new URLSearchParams({
    ...wxCoords(), timezone: WX_TZ, forecast_days: "16", past_days: "1",
    current: "temperature_2m,apparent_temperature,weather_code,wind_gusts_10m",
    hourly: "temperature_2m,apparent_temperature,weather_code,snowfall,rain,wind_gusts_10m,visibility,freezing_level_height,snow_depth",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_min,snowfall_sum,rain_sum,wind_gusts_10m_max,sunshine_duration",
  });
  // Ranges and chances from several models. Someone is waiting for the answer, so after 8 s it goes on with the single forecast.
  const ranges = Promise.race([WXB.load(WX_SPOTS), new Promise((_, no) => setTimeout(() => no(new Error("timeout")), 8000))])
    .catch((e: Error) => { console.error("blend", e.message); return null; }) as Promise<Row[] | null>;
  const res = await fetch("https://api.open-meteo.com/v1/forecast?" + p);
  if (!res.ok) throw new Error(`The weather service returned ${res.status}`);
  const d = await res.json(), arr = Array.isArray(d) ? d : [d], blend = await ranges;
  const now = new Date().toLocaleString("sv-SE", { timeZone: WX_TZ }).slice(0, 13).replace(" ", "T") + ":00";
  ctx.wx = Object.fromEntries(WX_SPOTS.map((s, i) => [s.id, blend ? WXB.apply(arr[i], blend[i], now) : arr[i]]));
  return ctx.wx;
}
function wxRanges(b?: Row) {
  if (!b) return {};
  return {
    snow_likely_cm: WXB.range(b.snow), chance_10cm_pct: b.snow.chance[10], chance_20cm_pct: b.snow.chance[20],
    ...(b.gust ? { gust_likely_kmh: WXB.range(b.gust), chance_gust70_pct: b.gust.chance[70] } : {}), confidence: b.confidence,
  };
}
async function typicalWeather(spots: string[]) {
  const y = new Date().getUTCFullYear();
  const p = new URLSearchParams({ ...wxCoords(), timezone: WX_TZ, start_date: `${y - 5}-01-01`, end_date: `${y}-01-15`, daily: "temperature_2m_max,temperature_2m_min,snowfall_sum" });
  const res = await fetch("https://archive-api.open-meteo.com/v1/archive?" + p);
  if (!res.ok) return null;
  const d = await res.json(), arr = Array.isArray(d) ? d : [d], out: Row = {};
  WX_SPOTS.forEach((s, i) => {
    if (!spots.includes(s.id)) return;
    const D = arr[i].daily, idx: number[] = [];
    D.time.forEach((t: string, j: number) => { const md = t.slice(5); if (md >= "01-02" && md <= "01-09" && D.temperature_2m_min[j] != null) idx.push(j); });
    const avg = (k: string) => idx.reduce((x, j) => x + (D[k][j] ?? 0), 0) / Math.max(1, idx.length);
    out[s.id] = { dates: "2–9 Jan", winters: new Set(idx.map((j) => D.time[j].slice(0, 4))).size, low_c: wr(avg("temperature_2m_min")), high_c: wr(avg("temperature_2m_max")), snow_cm_per_day: wr(avg("snowfall_sum"), 1), days_with_snow_pct: Math.round(100 * idx.filter((j) => (D.snowfall_sum[j] ?? 0) >= 1).length / Math.max(1, idx.length)) };
  });
  return out;
}
async function weatherTool(ctx: Ctx, a: Row) {
  const wx = await loadWeather(ctx), today = wxToday();
  const ids = !a.spot || a.spot === "all" ? WX_SPOTS.map((s) => s.id) : [a.spot];
  if (!ids.every((id) => wx[id])) throw new Error(`Unknown spot ${a.spot}`);
  const from = /^\d{4}-\d\d-\d\d$/.test(a.from_date ?? "") ? a.from_date : today;
  const to = /^\d{4}-\d\d-\d\d$/.test(a.to_date ?? "") ? a.to_date : new Date(Date.parse(from) + 6 * 864e5).toISOString().slice(0, 10);
  const hr = new Intl.DateTimeFormat("en-GB", { timeZone: WX_TZ, hour: "2-digit", hourCycle: "h23" }).format(new Date()).slice(0, 2);
  const out: Row = { now_local: new Date().toLocaleString("en-GB", { timeZone: WX_TZ }), source: ids.some((id) => wx[id].blend) ? "Several weather models combined, through Open-Meteo (not an official bulletin)" : "Open-Meteo model forecast (not an official bulletin)", spots: {} };
  let lastDay = "";
  for (const id of ids) {
    const f = wx[id], H = f.hourly, D = f.daily, ni = Math.max(0, H.time.indexOf(`${today}T${hr}:00`));
    let fresh = 0; for (let i = Math.max(0, ni - 24); i < ni; i++) fresh += H.snowfall[i] ?? 0;
    lastDay = D.time[D.time.length - 1];
    const days = D.time.map((t: string, i: number) => ({ t, i })).filter(({ t }: Row) => t >= from && t <= to && t >= today).map(({ t, i }: Row) => ({
      date: t, day: dayLabel(t), sky: WMO[D.weather_code[i]] ?? String(D.weather_code[i]), low_c: wr(D.temperature_2m_min[i]), high_c: wr(D.temperature_2m_max[i]), feels_low_c: wr(D.apparent_temperature_min[i]),
      snow_cm: wr(D.snowfall_sum[i], 1), rain_mm: wr(D.rain_sum[i], 1), gust_max_kmh: wr(D.wind_gusts_10m_max[i]), sun_hours: wr((D.sunshine_duration[i] ?? 0) / 3600, 1),
      ...wxRanges(f.blend?.[t]),
    }));
    const spot: Row = {
      where: WX_SPOTS.find((s) => s.id === id)!.name,
      now: { temp_c: wr(f.current.temperature_2m), feels_c: wr(f.current.apparent_temperature), sky: WMO[f.current.weather_code] ?? "", gusts_kmh: wr(f.current.wind_gusts_10m), fresh_snow_last_24h_cm: wr(fresh), snow_depth_cm: wr((H.snow_depth[ni] ?? 0) * 100), freezing_level_m: wr(H.freezing_level_height[ni]) },
      days,
    };
    if (a.hours) {
      spot.blocks = [];
      for (let i = 0; i < H.time.length; i += 3) {
        const t: string = H.time[i], day = t.slice(0, 10), h = +t.slice(11, 13);
        if (day < from || day > to || day < today || h < 6 || h > 21 || spot.blocks.length >= 12) continue;
        const sl = (k: string) => H[k].slice(i, i + 3).filter((x: any) => x != null);
        spot.blocks.push({ at: t.replace("T", " "), sky: WMO[H.weather_code[i]] ?? "", temp_c: wr(H.temperature_2m[i]), feels_c: wr(Math.min(...sl("apparent_temperature"))), snow_cm: wr(sl("snowfall").reduce((x: number, y: number) => x + y, 0), 1), gust_kmh: wr(Math.max(...sl("wind_gusts_10m"))), visibility_m: wr(Math.min(...sl("visibility"))) });
      }
    }
    out.spots[id] = spot;
  }
  out.forecast_reaches = lastDay;
  if (to > lastDay) {
    out.beyond_forecast = `Dates after ${lastDay} are not forecast yet; the forecast reaches 16 days ahead.`;
    const typ = await typicalWeather(ids).catch(() => null);
    if (typ) out.typical_for_trip_dates = typ;
  }
  return out;
}

async function loadPacking(ctx: Ctx) {
  const { data, error } = await ctx.sb.from("packing_items").select("id,category,name,position,checked").eq("trip_id", ctx.trip.id).order("position");
  if (error) throw error; return data as Row[];
}
// Match by id, then exact name (case-insensitive), then a unique partial name.
function pickItems(items: Row[], wanted: string[]) {
  const hit: Row[] = [], miss: string[] = [];
  for (const w of wanted) {
    const k = String(w).trim().toLowerCase();
    let m = items.filter((i) => i.id === w);
    if (!m.length) m = items.filter((i) => i.name.toLowerCase() === k);
    if (!m.length) { const p = items.filter((i) => i.name.toLowerCase().includes(k)); if (p.length === 1) m = p; }
    m.length ? hit.push(...m) : miss.push(w);
  }
  return { hit: [...new Map(hit.map((i) => [i.id, i])).values()], miss };
}
const NO_LIST = { error: "This person has no packing list yet. Ask them to open the Packing tab once; it creates their list from the group list." };

async function runTool(ctx: Ctx, name: string, a: Row): Promise<unknown> {
  const tripDays = days(ctx.trip), last = tripDays[tripDays.length - 1];
  const checkSlot = (date: string, meal: string) => {
    if (!tripDays.includes(date)) throw new Error(`${date} is not a trip day (${tripDays[0]} to ${last})`);
    if (meal === "dinner" && date === last) throw new Error(`No dinner on ${date}: it is the departure day`);
  };
  if (name === "get_trip_overview") {
    const { plan, favs } = await loadPlan(ctx);
    const m = await ctx.sb.from("trip_members").select("email,role");
    const slot = (d: string, meal: string) => {
      const p = plan.find((x) => x.night === d && x.meal === meal); if (!p) return null;
      const r = ctx.byId.get(p.restaurant_id);
      return { restaurant_id: p.restaurant_id, name: r?.name, where: r ? (r.zone === "slope" ? `${r.side} slopes` : r.village) : null, booked: p.booked, pending: p.pending, card_given: p.card_given, note: p.note ?? null, time: p.res_time ? String(p.res_time).slice(0, 5) : null, book_ahead: !!r?.book_ahead };
    };
    return {
      trip: { name: ctx.trip.name, from: ctx.trip.start_date, to: ctx.trip.end_date, resort: ctx.trip.resort?.name, max_walk_min: ctx.trip.max_walk },
      you: ctx.email, members: m.data ?? [],
      days: tripDays.map((d) => ({ date: d, day: dayLabel(d), dinner: d === last ? "no dinner (departure)" : slot(d, "dinner") })),
      favourites: [...favs].map((id) => ctx.byId.get(id)?.name ?? id),
      your_packing: await loadPacking(ctx).then((p) => p.length ? `${p.filter((i) => i.checked).length} of ${p.length} items packed` : "no list yet").catch(() => "unavailable"),
    };
  }
  if (name === "get_ski_plan") {
    const s = await ctx.sb.from("ski_plan").select("day,plan,updated_at").eq("trip_id", ctx.trip.id).order("day");
    if (s.error) throw s.error;
    const show = (x: any) => ({ id: x.id, area: x.name, route: x.steps, lunch_ideas: (x.lunch ?? []).map((id: string) => ({ id, name: ctx.byId.get(id)?.name ?? id })) });
    return {
      days: (s.data ?? []).map((x: any) => ({ date: x.day, day: dayLabel(x.day), chosen_by: x.plan.by === "group" ? "the group (stays until reset)" : "automatic", pick: show(x.plan.pick), why: [x.plan.short, ...(x.plan.why ?? [])], alternative: { ...show(x.plan.alternative), when: x.plan.alternative_when }, avoid: x.plan.skip, forecast: x.plan.weather, forecast_certainty: x.plan.confidence, options: x.plan.options ?? [], updated_at: x.updated_at })),
      all_areas: AREAS.map((a) => ({ id: a.id, name: a.name, side: a.side, km_of_runs: a.km, about: a.about, reached: byBus(a.id) ? "by bus" : "on skis" })),
    };
  }
  if (name === "change_ski_day" || name === "reset_ski_day") {
    if (!tripDays.slice(1, -1).includes(a.date)) throw new Error(`${a.date} is not a ski day (${tripDays[1]} to ${tripDays[tripDays.length - 2]})`);
    if (a.date < wxToday()) throw new Error("That day is over");
    const s = await ctx.sb.from("ski_plan").select("day,plan").eq("trip_id", ctx.trip.id);
    if (s.error) throw s.error;
    const old = (s.data as Row[]).find((x) => x.day === a.date)?.plan;
    if (!old) throw new Error("There is no plan for that day yet. It is written once the forecast reaches it");
    const store = async (plan: Row) => {
      const { data, error } = await ctx.sb.from("ski_plan").update({ plan, updated_at: new Date().toISOString() }).eq("trip_id", ctx.trip.id).eq("day", a.date).select("day");
      if (error) throw error; if (!data?.length) throw new Error("The change was not saved");
      ctx.changed = true;
    };
    if (name === "reset_ski_day") {
      if (old.by !== "group") return { ok: true, note: "That day already follows the automatic plan" };
      // The automatic plan from before the change, with today's weather; the next check rewrites it if the forecast has moved.
      const auto = { ...old.auto, weather: old.weather, confidence: old.confidence, options: old.options };
      await store(auto);
      return { ok: true, day: dayLabel(a.date), back_to: auto.pick.name, note: "The next forecast check, within 6 hours, rewrites it if the weather has changed" };
    }
    const area = areaById(a.area); if (!area) throw new Error(`Unknown area ${a.area}`);
    const cut = (x: unknown, max: number) => String(x ?? "").replace(/\s+/g, " ").trim().slice(0, max);
    const altId = [a.alternative, old.pick.id, old.alternative.id, "brevieres", "day-off"].find((x) => x && areaById(x) && groupOf(x) !== groupOf(area.id))!;
    if (a.alternative && altId !== a.alternative) throw new Error("The alternative must be a different place from the pick");
    const lunch = (a.lunch ?? []).slice(0, 3); const bad = lunch.find((id: string) => !ctx.byId.has(id)); if (bad) throw new Error(`Unknown restaurant id ${bad}`);
    const used = (s.data as Row[]).filter((x) => x.day !== a.date).flatMap((x) => x.plan.pick.lunch ?? []);
    const part = (id: string) => id === old.pick.id ? old.pick : id === old.alternative.id ? old.alternative : side(id, ctx.rest, ctx.trip.resort, used);
    const pick = { ...part(area.id), ...(lunch.length ? { lunch } : {}) };
    const { auto: earlier, ...now } = old;
    await store({ ...now, pick, alternative: part(altId), short: cut(a.reason, 220), why: [], alternative_when: cut(a.alternative_when, 180) || "If the weather or the lifts don\u2019t suit the first choice.", skip: null, by: "group", auto: old.by === "group" ? earlier : now });
    const opt = (old.options ?? []).find((x: Row) => x.id === area.id);
    const again = (s.data as Row[]).filter((x) => x.day !== a.date && areaById(x.plan.pick.id) && groupOf(x.plan.pick.id) === groupOf(area.id)).map((x) => dayLabel(x.day));
    return { ok: true, day: dayLabel(a.date), pick: pick.name, alternative: areaById(altId)!.name, lunch_ideas: pick.lunch.map((id: string) => ctx.byId.get(id)?.name ?? id),
      warnings: [...(byBus(area.id) ? ["Reached by bus, not on skis"] : []), ...(opt ? opt.against : ["Not among the good options for that day's forecast"]), ...(again.length ? [`Same place as ${again.join(" and ")}`] : [])], stays: "until someone asks to reset the day, also if the forecast changes" };
  }
  if (name === "search_restaurants") {
    const { plan, favs } = await loadPlan(ctx); const planned = new Set(plan.map((p) => p.restaurant_id));
    const q = (a.text ?? "").toLowerCase().trim();
    let rows = ctx.rest.filter((r) => (!a.zone || a.zone === "any" || r.zone === a.zone)
      && (!a.side || r.side === a.side) && (!a.meal || serves(r, a.meal))
      && (!a.min_rating || (r.rating?.value ?? 0) >= a.min_rating)
      && (!a.max_walk_min || (r.zone === "village" && (walkMin(ctx, r) ?? 999) <= a.max_walk_min))
      && (!a.price?.length || a.price.includes(r.price)) && (a.online_booking == null || !!r.booking_url === a.online_booking)
      && (!a.favourites_only || favs.has(r.id)) && (a.in_plan == null || planned.has(r.id) === a.in_plan)
      && (!q || [r.name, r.cuisine, r.description, (r.signature ?? []).join(" "), r.sector, r.access, r.village, r.side, (r.categories ?? []).join(" ")].join(" ").toLowerCase().includes(q)));
    const s = a.sort ?? "rating";
    rows.sort((x, y) => s === "walk" ? (walkMin(ctx, x) ?? 999) - (walkMin(ctx, y) ?? 999)
      : s === "altitude" ? (y.altitude_m ?? 0) - (x.altitude_m ?? 0)
      : s === "price" ? (x.price ?? "zzzz").length - (y.price ?? "zzzz").length
      : s === "name" ? x.name.localeCompare(y.name)
      : (y.rating?.value ?? 0) - (x.rating?.value ?? 0) || (y.rating?.count ?? 0) - (x.rating?.count ?? 0));
    const total = rows.length; rows = rows.slice(0, Math.min(40, a.limit ?? 10));
    return { total_matches: total, results: rows.map((r) => brief(ctx, r, plan, favs)) };
  }
  if (name === "get_restaurant") {
    const r = ctx.byId.get(a.id); if (!r) throw new Error(`Unknown restaurant id ${a.id}`);
    const { plan, favs } = await loadPlan(ctx);
    return { ...brief(ctx, r, plan, favs), address: r.address, description: r.description, signature: r.signature, hours: r.hours, access_on_skis: r.access, pedestrian_access: r.pedestrian_access, booking_url: r.booking_url, phone: r.phone, website: r.website, notes: r.notes, rating_source_url: r.rating?.url, rating_note: r.rating?.rank };
  }
  if (name === "set_meal") {
    checkSlot(a.date, a.meal);
    if (a.restaurant_id == null) {
      const { error } = await ctx.sb.from("plan_nights").delete().eq("trip_id", ctx.trip.id).eq("night", a.date).eq("meal", a.meal);
      if (error) throw error; ctx.changed = true; return { ok: true, cleared: `${a.date} ${a.meal}` };
    }
    const r = ctx.byId.get(a.restaurant_id); if (!r) throw new Error(`Unknown restaurant id ${a.restaurant_id}`);
    if (!serves(r, a.meal)) throw new Error(`${r.name} does not serve ${a.meal} (serves: ${(r.meals ?? []).join(", ")})`);
    const { error } = await ctx.sb.from("plan_nights").upsert({ trip_id: ctx.trip.id, night: a.date, meal: a.meal, restaurant_id: r.id, booked: false, pending: false, card_given: false, note: null, res_time: null });
    if (error) throw error; ctx.changed = true; return { ok: true, set: `${dayLabel(a.date)} ${a.meal}: ${r.name}` };
  }
  if (name === "update_status") {
    checkSlot(a.date, a.meal);
    const patch: Row = {};
    if (a.booked != null) { patch.booked = a.booked; if (a.booked) patch.pending = false; }
    if (a.pending != null) { patch.pending = a.pending; if (a.pending) patch.booked = false; }
    if (a.card_given != null) patch.card_given = a.card_given;
    if (a.time != null) { const t = String(a.time).trim(); if (t && !/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) throw new Error("time must be HH:MM"); patch.res_time = t || null; }
    if (a.note != null) patch.note = String(a.note).trim().slice(0, 500) || null;
    if (!Object.keys(patch).length) throw new Error("Nothing to change");
    const { data, error } = await ctx.sb.from("plan_nights").update(patch).eq("trip_id", ctx.trip.id).eq("night", a.date).eq("meal", a.meal).select("night");
    if (error) throw error; if (!data?.length) throw new Error(`Nothing is planned for ${a.date} ${a.meal}`);
    ctx.changed = true; return { ok: true, ...patch };
  }
  if (name === "get_packing_list") {
    const all = await loadPacking(ctx); if (!all.length) return NO_LIST;
    const cat = (a.category ?? "").toLowerCase().trim(), st = a.status ?? "all";
    const rows = all.filter((i) => (!cat || i.category.toLowerCase() === cat) && (st === "all" || (st === "packed") === i.checked));
    const groups: Record<string, Row[]> = {};
    rows.forEach((i) => (groups[i.category] ??= []).push({ id: i.id, name: i.name, packed: i.checked }));
    return { owner: ctx.email, packed: all.filter((i) => i.checked).length, total: all.length, showing: st, categories: groups };
  }
  if (name === "set_packed") {
    const all = await loadPacking(ctx); if (!all.length) return NO_LIST;
    const { hit, miss } = pickItems(all, a.items ?? []);
    if (hit.length) {
      const { error } = await ctx.sb.from("packing_items").update({ checked: !!a.packed }).in("id", hit.map((i) => i.id));
      if (error) throw error; ctx.changed = true;
    }
    return { ok: true, [a.packed ? "ticked" : "unticked"]: hit.map((i) => i.name), not_found: miss };
  }
  if (name === "add_packing_item") {
    const all = await loadPacking(ctx);
    const nm = String(a.name ?? "").trim().replace(/\s+/g, " ").slice(0, 80), c0 = String(a.category ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
    if (!nm || !c0) throw new Error("Give a category and an item name");
    const cat = all.find((i) => i.category.toLowerCase() === c0.toLowerCase())?.category ?? c0;
    if (all.some((i) => i.category === cat && i.name.toLowerCase() === nm.toLowerCase())) return { ok: true, note: `${nm} is already in ${cat}` };
    const pos = all.reduce((m, i) => Math.max(m, i.position), 0) + 1;
    const { error } = await ctx.sb.from("packing_items").insert({ trip_id: ctx.trip.id, category: cat, name: nm, position: pos });
    if (error) throw error; ctx.changed = true; return { ok: true, added: nm, category: cat };
  }
  if (name === "remove_packing_item") {
    const all = await loadPacking(ctx); if (!all.length) return NO_LIST;
    const { hit, miss } = pickItems(all, a.items ?? []);
    if (hit.length) {
      const { error } = await ctx.sb.from("packing_items").delete().in("id", hit.map((i) => i.id));
      if (error) throw error; ctx.changed = true;
    }
    return { ok: true, removed: hit.map((i) => i.name), not_found: miss };
  }
  if (name === "set_favourite") {
    const r = ctx.byId.get(a.restaurant_id); if (!r) throw new Error(`Unknown restaurant id ${a.restaurant_id}`);
    const q = a.favourite
      ? ctx.sb.from("favourites").upsert({ trip_id: ctx.trip.id, restaurant_id: r.id }, { ignoreDuplicates: true })
      : ctx.sb.from("favourites").delete().eq("trip_id", ctx.trip.id).eq("restaurant_id", r.id);
    const { error } = await q; if (error) throw error; ctx.changed = true; return { ok: true, name: r.name, favourite: a.favourite };
  }
  if (name === "get_weather") return weatherTool(ctx, a);
  throw new Error(`Unknown tool ${name}`);
}

function systemPrompt(ctx: Ctx) {
  const t = ctx.trip;
  return `You are the trip assistant inside "Gazezet Basecamp", the La Gazezet ski club's shared trip app (restaurants, weather, alerts, meeting points, packing) for a ski trip to Tignes, France (${t.start_date} to ${t.end_date}; staying at ${t.resort?.name ?? "an unset resort"}; walking limit ${t.max_walk} min). You talk to ${ctx.email}, one of the trip members. Today is ${new Date().toISOString().slice(0, 10)}.

You can read the plan and the restaurant data and change the shared plan with your tools. You can also read and edit ${ctx.email}'s own packing list. Rules:
- Use tools for every fact about restaurants or the plan; never invent ratings, prices, hours, phone numbers or links. Ratings are a snapshot from November 2026.
- Make changes only when the user asks for them. If a request would change more than 3 meal slots or ski days, or clear the plan, list what you will do and ask for a yes first. After changing anything, say exactly what changed.
- You cannot book tables, send messages, or make payments. To help with booking, give the restaurant's booking link or phone number from get_restaurant.
- Never ask for or store card numbers; "card given" is only a yes/no tick.
- The plan is shared live with every member, so changes you make are visible to everyone.
- The packing list is personal: it belongs only to the person you are talking to ("my list", "I", "me" mean ${ctx.email}). You cannot see other members' lists; say so if asked. Use get_packing_list for any packing question (status "unpacked" for "what haven't I packed"), and tick, add or remove items only when the person asks. Group the answer by category.
- Village walking times are estimates (straight line x1.3 at 4.2 km/h). Slope venues are reached on skis; mention the access route when useful.
- For weather, snow or "which day is best" questions, use get_weather (village 2,100 m, glacier 3,000 m, Val d'Isère 1,850 m). For where to ski, or where to have lunch on a ski day, start from get_ski_plan and say it follows the forecast. You can adjust that plan with change_ski_day and reset_ski_day. When the person names the day and the place, or asks to swap days, do it, then pass on the warnings and offer a better option if there is one. When they only say what they want (easier, less wind, no bus), suggest one or two places from that day's options and ask before changing. The group skis 20 to 30 km a day or more on blue and red runs and likes days in Val d'Isère, so don't suggest a short or easy day unless asked. km is an estimate of the runs on the day's route, without the lifts. The group wants to ski out of the door and ski home, so offer a place reached by bus only when asked or when nothing on skis suits, and say that it is a bus trip. Say that a changed day stays as set even if the forecast changes, and that you can put it back. The group plans and books dinners only: never list a missing lunch as something to plan or book. Snow and gusts combine several weather models: give the likely range (snow_likely_cm, gust_likely_kmh; 3 in 5 chance) as in the weather tab, not the middle value (snow_cm, gust_max_kmh) alone, add a chance where useful, and say the forecast is unsure when confidence is low. Never present the top of a range as the forecast. If the range fields are missing, use the plain values. Say that days far ahead are only a trend, and for dates beyond the forecast give the typical weather and say when the real forecast arrives. You have no lift-status or avalanche data; point to the Tignes app and Météo-France for those.
- Be concise and practical. Use short paragraphs or bullet lists, **bold** for restaurant names, and dates like "Mon 4 Jan". Reply in the user's language.`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "Use POST" }, 405);
  try {
    const auth = req.headers.get("Authorization") ?? "";
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
    const { data: u } = await sb.auth.getUser(auth.replace(/^Bearer\s+/i, ""));
    if (!u?.user?.email) return json(req, { error: "Please sign in again." }, 401);
    const t = await sb.from("trips").select("id,name,start_date,end_date,resort,max_walk").order("start_date").limit(1);
    if (t.error) throw t.error;
    if (!t.data?.length) return json(req, { error: "You aren't on this trip's list." }, 403);
    const key = Deno.env.get("OPENROUTER_API_KEY");
    if (!key) return json(req, { error: "The assistant isn't configured yet: OPENROUTER_API_KEY secret is missing." }, 503);

    // The conversation is stored in chat_sessions / chat_messages (private to each person).
    const body = await req.json().catch(() => ({}));
    const text = typeof body.message === "string" ? body.message.trim().slice(0, MAX_CHARS) : "";
    if (!text) return json(req, { error: "Send a message." }, 400);
    let sessionId: string | null = typeof body.session_id === "string" ? body.session_id : null;
    const history: Row[] = [];
    if (sessionId) {
      const own = await sb.from("chat_sessions").select("id").eq("id", sessionId).maybeSingle();
      if (!own.data) sessionId = null;
      else {
        const h = await sb.from("chat_messages").select("role,content").eq("session_id", sessionId).order("id", { ascending: false }).limit(MAX_HISTORY - 1);
        if (h.error) throw h.error;
        history.push(...(h.data as Row[]).reverse().map((m) => ({ role: m.role, content: m.content })));
      }
    }
    history.push({ role: "user", content: text });
    const finish = async (reply: string) => {
      let saved = true, title: string | undefined;
      try {
        if (!sessionId) {
          title = text.length > 60 ? text.slice(0, 57).trimEnd() + "…" : text;
          const s = await sb.from("chat_sessions").insert({ trip_id: ctx.trip.id, title }).select("id").single();
          if (s.error) throw s.error; sessionId = s.data.id;
        }
        const m = await sb.from("chat_messages").insert([
          // Both rows list every column: in a multi-row insert a missing column is sent as null, not its default.
          { session_id: sessionId, role: "user", content: text, changed: false },
          { session_id: sessionId, role: "assistant", content: reply || "(no answer)", changed: ctx.changed },
        ]);
        if (m.error) throw m.error;
        await sb.from("chat_sessions").update({ updated_at: new Date().toISOString() }).eq("id", sessionId);
      } catch (e) { saved = false; console.error("save chat", e); }
      return { reply, changed: ctx.changed, actions, session_id: sessionId, title, saved };
    };

    const rs = await sb.from("restaurants").select("data,zone");
    if (rs.error) throw rs.error;
    const rest: Row[] = (rs.data as Row[]).map((x) => ({ ...x.data, zone: x.zone }));
    for (const z of ["village", "slope"]) {
      rest.filter((r) => r.zone === z && r.rating?.value).sort((x, y) => y.rating.value - x.rating.value || (y.rating.count ?? 0) - (x.rating.count ?? 0))
        .forEach((r, i, all) => { r.rank = `#${i + 1} of ${all.length} rated ${z === "slope" ? "on the slopes" : "in the villages"}`; });
    }
    const actions: string[] = [];
    const ctx: Ctx = { sb, trip: t.data[0], rest, byId: new Map(rest.map((r) => [r.id, r])), email: u.user.email, changed: false };

    const messages: Row[] = [{ role: "system", content: systemPrompt(ctx) }, ...history];
    const wantStream = body.stream === true;

    // One model call, streamed from OpenRouter: text goes to onText as it arrives, tool calls are collected.
    // name labels the call in the Langfuse trace (see _shared/trace.ts).
    const callModel = async (onText: (s: string) => void, name: string) => {
      const start = Date.now();
      const payload = { model: MODEL, messages: [...messages], tools: TOOLS, max_tokens: MAX_TOKENS, temperature: 0.3 };
      try {
        const out = await streamModel(payload, onText);
        generation({ name, start, body: payload, data: out.meta, message: out.msg });
        return out.msg;
      } catch (e) {
        generation({ name, start, body: payload, error: (e as Error).message });
        throw e;
      }
    };
    const streamModel = async (payload: Row, onText: (s: string) => void) => {
      const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "HTTP-Referer": ALLOWED_ORIGINS[0], "X-Title": "Gazezet Basecamp" },
        body: JSON.stringify(withUsage({ ...payload, stream: true })),
      });
      if (!res.ok || !res.body) {
        console.error("openrouter", res.status, (await res.text().catch(() => "")).slice(0, 500));
        throw new ModelError(res.status);
      }
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = "", content = "";
      const calls: Row[] = [];
      const meta: Row = {}; // model, provider and usage (the last chunk carries the token counts and cost)
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += value;
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
          if (!line.startsWith("data:")) continue; // skips keep-alive comments
          const data = line.slice(5).trim();
          if (data === "[DONE]") continue;
          let j: Row;
          try { j = JSON.parse(data); } catch { continue; }
          if (j.error) { console.error("openrouter stream", JSON.stringify(j.error).slice(0, 500)); throw new ModelError(Number(j.error.code) || 502); }
          if (j.model) meta.model = j.model;
          if (j.provider) meta.provider = j.provider;
          if (j.usage) meta.usage = j.usage;
          const d = j.choices?.[0]?.delta;
          if (!d) continue;
          if (d.content) { content += d.content; onText(d.content); }
          for (const tc of d.tool_calls ?? []) {
            const c = (calls[tc.index ?? 0] ??= { id: "", type: "function", function: { name: "", arguments: "" } });
            if (tc.id) c.id = tc.id;
            if (tc.function?.name) c.function.name += tc.function.name;
            if (tc.function?.arguments) c.function.arguments += tc.function.arguments;
          }
        }
      }
      return { msg: { content, tool_calls: calls.filter(Boolean) }, meta };
    };

    // emit sends progress to a streaming client: delta (text), reset (drop text before a tool step), tool (status).
    const run = async (emit: (o: Row) => void) => {
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const msg = await callModel((s) => emit({ t: "delta", text: s }), `round ${round + 1}`);
        messages.push({ role: "assistant", content: msg.content, ...(msg.tool_calls.length ? { tool_calls: msg.tool_calls } : {}) });
        if (!msg.tool_calls.length) return await finish(msg.content);
        if (msg.content) emit({ t: "reset" });
        for (const call of msg.tool_calls) {
          emit({ t: "tool", label: TOOL_LABEL[call.function.name] ?? "Working" });
          let result: unknown;
          try {
            const args = JSON.parse(call.function.arguments || "{}");
            result = await span(call.function.name, "tool", args, () => runTool(ctx, call.function.name, args));
            if (["set_meal", "update_status", "set_favourite", "set_packed", "add_packing_item", "remove_packing_item", "change_ski_day", "reset_ski_day"].includes(call.function.name)) actions.push(call.function.name);
          } catch (e) { result = { error: (e as Error).message ?? String(e) }; }
          messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result) });
        }
      }
      return await finish("I took too many steps on that one. Could you ask in a simpler way?");
    };
    // One Langfuse trace per message; the chat session (new or existing) groups a conversation.
    const tracedRun = (emit: (o: Row) => void) => traced("trip-assistant",
      { userId: u.user.id, sessionId: sessionId ?? undefined, tags: ["trip-assistant"], input: { message: text } },
      async (trace) => { const r = await run(emit); trace.setSession(r.session_id); return r; });
    const modelErr = (e: ModelError) => `The AI service returned an error (${e.status}). Try again in a moment.`;

    if (!wantStream) {
      try { return json(req, await tracedRun(() => {})); } catch (e) {
        if (e instanceof ModelError) return json(req, { error: modelErr(e) }, 502);
        throw e;
      }
    }
    // Streaming reply: one JSON object per line, ending with {t:"done", ...} or {t:"error"}.
    const enc = new TextEncoder();
    const stream = new ReadableStream({
      async start(c) {
        const emit = (o: Row) => { try { c.enqueue(enc.encode(JSON.stringify(o) + "\n")); } catch { /* the page went away */ } };
        try { emit({ t: "done", ...(await tracedRun(emit)) }); } catch (e) {
          console.error(e);
          emit({ t: "error", error: e instanceof ModelError ? modelErr(e) : "Something went wrong in the assistant. Try again." });
        }
        try { c.close(); } catch { /* already closed */ }
      },
    });
    return new Response(stream, { headers: { ...cors(req), "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-cache" } });
  } catch (e) {
    console.error(e);
    return json(req, { error: "Something went wrong in the assistant. Try again." }, 500);
  }
});
