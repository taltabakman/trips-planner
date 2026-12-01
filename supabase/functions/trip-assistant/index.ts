// Trip assistant: a chat agent that reads and edits the trip plan for a signed-in trip member.
// Every database call runs with the caller's own token, so the row-level security rules apply.
// The OpenRouter key lives only in this function's secrets (OPENROUTER_API_KEY), never in the page.
import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2.45.4";

const MODEL = Deno.env.get("ASSISTANT_MODEL") ?? "anthropic/claude-sonnet-5.5";
const ALLOWED_ORIGINS = ["https://trips-planner-wxvz.netlify.app", "http://localhost:8130", "http://127.0.0.1:8130"];
// Vercel production and preview addresses for this project (trips-planner*.vercel.app).
const VERCEL_ORIGIN = /^https:\/\/trips-planner[a-z0-9-]*\.vercel\.app$/;
const MAX_ROUNDS = 8, MAX_HISTORY = 16, MAX_CHARS = 2000;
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
class ModelError extends Error { status: number; constructor(status: number) { super(`model ${status}`); this.status = status; } }
const TOOL_LABEL: Record<string, string> = {
  get_trip_overview: "Reading the plan", search_restaurants: "Searching restaurants", get_restaurant: "Looking up the restaurant",
  set_meal: "Updating the plan", update_status: "Updating booking ticks", set_favourite: "Updating favourites",
  get_packing_list: "Checking your packing list", set_packed: "Updating your packing list",
  add_packing_item: "Updating your packing list", remove_packing_item: "Updating your packing list",
};
interface Ctx { sb: SupabaseClient; trip: Row; rest: Row[]; byId: Map<string, Row>; email: string; changed: boolean }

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
    ctx.sb.from("plan_nights").select("night,meal,restaurant_id,booked,pending,card_given,updated_at").eq("trip_id", ctx.trip.id),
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
  { name: "get_trip_overview", description: "Trip dates, resort, walking limit, members, and the full lunch/dinner plan with booking status and favourites. Call this first for any question about the plan.", parameters: { type: "object", properties: {} } },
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
    name: "set_meal", description: "Put a restaurant on a day's lunch or dinner (replacing what is there and resetting its booking ticks), or clear the slot with restaurant_id null. Dinners exist from the first day to the night before departure; lunches every day.",
    parameters: { type: "object", properties: { date: { type: "string", description: "YYYY-MM-DD" }, meal: { type: "string", enum: ["lunch", "dinner"] }, restaurant_id: { type: ["string", "null"] } }, required: ["date", "meal", "restaurant_id"] },
  },
  {
    name: "update_status", description: "Change the ticks on a planned meal. booked and pending are exclusive: setting one true clears the other. card_given marks that the restaurant holds a credit card as guarantee (only a yes/no, never card details).",
    parameters: { type: "object", properties: { date: { type: "string" }, meal: { type: "string", enum: ["lunch", "dinner"] }, booked: { type: "boolean" }, pending: { type: "boolean" }, card_given: { type: "boolean" } }, required: ["date", "meal"] },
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
].map((t) => ({ type: "function", function: t }));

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
      return { restaurant_id: p.restaurant_id, name: r?.name, where: r ? (r.zone === "slope" ? `${r.side} slopes` : r.village) : null, booked: p.booked, pending: p.pending, card_given: p.card_given, book_ahead: !!r?.book_ahead };
    };
    return {
      trip: { name: ctx.trip.name, from: ctx.trip.start_date, to: ctx.trip.end_date, resort: ctx.trip.resort?.name, max_walk_min: ctx.trip.max_walk },
      you: ctx.email, members: m.data ?? [],
      days: tripDays.map((d) => ({ date: d, day: dayLabel(d), lunch: slot(d, "lunch"), dinner: d === last ? "no dinner (departure)" : slot(d, "dinner") })),
      favourites: [...favs].map((id) => ctx.byId.get(id)?.name ?? id),
      your_packing: await loadPacking(ctx).then((p) => p.length ? `${p.filter((i) => i.checked).length} of ${p.length} items packed` : "no list yet").catch(() => "unavailable"),
    };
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
    const { error } = await ctx.sb.from("plan_nights").upsert({ trip_id: ctx.trip.id, night: a.date, meal: a.meal, restaurant_id: r.id, booked: false, pending: false, card_given: false });
    if (error) throw error; ctx.changed = true; return { ok: true, set: `${dayLabel(a.date)} ${a.meal}: ${r.name}` };
  }
  if (name === "update_status") {
    checkSlot(a.date, a.meal);
    const patch: Row = {};
    if (a.booked != null) { patch.booked = a.booked; if (a.booked) patch.pending = false; }
    if (a.pending != null) { patch.pending = a.pending; if (a.pending) patch.booked = false; }
    if (a.card_given != null) patch.card_given = a.card_given;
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
  throw new Error(`Unknown tool ${name}`);
}

function systemPrompt(ctx: Ctx) {
  const t = ctx.trip;
  return `You are the trip assistant inside "Tignes Table Planner", a shared restaurant planner for a ski trip to Tignes, France (${t.start_date} to ${t.end_date}; staying at ${t.resort?.name ?? "an unset resort"}; walking limit ${t.max_walk} min). You talk to ${ctx.email}, one of the trip members. Today is ${new Date().toISOString().slice(0, 10)}.

You can read the plan and the restaurant data and change the shared plan with your tools. You can also read and edit ${ctx.email}'s own packing list. Rules:
- Use tools for every fact about restaurants or the plan; never invent ratings, prices, hours, phone numbers or links. Ratings are a snapshot from November 2026.
- Make changes only when the user asks for them. If a request would change more than 3 meal slots, or clear the plan, list what you will do and ask for a yes first. After changing anything, say exactly what changed.
- You cannot book tables, send messages, or make payments. To help with booking, give the restaurant's booking link or phone number from get_restaurant.
- Never ask for or store card numbers; "card given" is only a yes/no tick.
- The plan is shared live with every member, so changes you make are visible to everyone.
- The packing list is personal: it belongs only to the person you are talking to ("my list", "I", "me" mean ${ctx.email}). You cannot see other members' lists; say so if asked. Use get_packing_list for any packing question (status "unpacked" for "what haven't I packed"), and tick, add or remove items only when the person asks. Group the answer by category.
- Village walking times are estimates (straight line x1.3 at 4.2 km/h). Slope venues are reached on skis; mention the access route when useful.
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
    const callModel = async (onText: (s: string) => void) => {
      const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "HTTP-Referer": ALLOWED_ORIGINS[0], "X-Title": "Tignes Table Planner" },
        body: JSON.stringify({ model: MODEL, messages, tools: TOOLS, max_tokens: 1200, temperature: 0.3, stream: true }),
      });
      if (!res.ok || !res.body) {
        console.error("openrouter", res.status, (await res.text().catch(() => "")).slice(0, 500));
        throw new ModelError(res.status);
      }
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = "", content = "";
      const calls: Row[] = [];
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
      return { content, tool_calls: calls.filter(Boolean) };
    };

    // emit sends progress to a streaming client: delta (text), reset (drop text before a tool step), tool (status).
    const run = async (emit: (o: Row) => void) => {
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const msg = await callModel((s) => emit({ t: "delta", text: s }));
        messages.push({ role: "assistant", content: msg.content, ...(msg.tool_calls.length ? { tool_calls: msg.tool_calls } : {}) });
        if (!msg.tool_calls.length) return await finish(msg.content);
        if (msg.content) emit({ t: "reset" });
        for (const call of msg.tool_calls) {
          emit({ t: "tool", label: TOOL_LABEL[call.function.name] ?? "Working" });
          let result: unknown;
          try {
            result = await runTool(ctx, call.function.name, JSON.parse(call.function.arguments || "{}"));
            if (["set_meal", "update_status", "set_favourite", "set_packed", "add_packing_item", "remove_packing_item"].includes(call.function.name)) actions.push(call.function.name);
          } catch (e) { result = { error: (e as Error).message ?? String(e) }; }
          messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result) });
        }
      }
      return await finish("I took too many steps on that one. Could you ask in a simpler way?");
    };
    const modelErr = (e: ModelError) => `The AI service returned an error (${e.status}). Try again in a moment.`;

    if (!wantStream) {
      try { return json(req, await run(() => {})); } catch (e) {
        if (e instanceof ModelError) return json(req, { error: modelErr(e) }, 502);
        throw e;
      }
    }
    // Streaming reply: one JSON object per line, ending with {t:"done", ...} or {t:"error"}.
    const enc = new TextEncoder();
    const stream = new ReadableStream({
      async start(c) {
        const emit = (o: Row) => { try { c.enqueue(enc.encode(JSON.stringify(o) + "\n")); } catch { /* the page went away */ } };
        try { emit({ t: "done", ...(await run(emit)) }); } catch (e) {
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
