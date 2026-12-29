// The ski areas the plan can choose from, and the free part of the choice: plain rules that turn a day's forecast into
// a score per area. Shared with the trip assistant, which changes days on request. Only the best few go to the model, so it can't invent an area, a lift or a restaurant.
// Lift connections were checked against the OpenStreetMap data in build/slopes; `limit` is a rule of thumb for the
// glacier gust (km/h) at which the area's main lifts may stop, not a figure from the resort. `km` is the length of the runs on
// the route in site/ski_routes.json (build/slopes/build_routes.py). The group skis 20 to 30 km a day or more.
// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;

export interface Area {
  id: string; group: string; // areas in one group count as the same place when the week is spread out
  name: string; side: string; appeal: number; limit: number; top: number; trees: number; km: number; cross: boolean; far: number;
  about: string; steps: string[]; lunch: string[];
}
const BUS = "Free ski bus from Val Claret";
const CROSS = "Tufs chair from Val Claret to Tovière";
// Free Tignes 1800 - Val d'Isère bus, winter 2026-27, from valdisere.com ("Free shuttles", purple and red lines).
const VAL_BUS = "Free bus to Tignes 1800, then the free Val d’Isère bus to La Daille at 8:15, 8:45 or 11:00 (10 minutes)";
const VAL_BACK = "Buses back from La Daille at 14:20, 16:25, 17:25 and 18:20. The road can close in heavy snow, so check first";
// On skis from Val Claret to Le Lac and beyond, and back (traced in the OpenStreetMap data: blue and red runs only).
const TO_LAC = "On skis from Val Claret: Tichot chair, blue runs across to the Grand Huit chair, then down to Le Lac";
const LAC_HOME = "Home on skis: Paquis chair from Le Lac, then the blue Henri run to Val Claret. Check when the chair closes";
const HOME = "Home on the Tommeuses chair over Tovière. Check when it closes and don’t miss it.";
export const AREAS: Area[] = [
  { id: "grande-motte", group: "grande-motte", name: "Grande Motte glacier", side: "Tignes", appeal: 64, limit: 50, top: 3450, trees: 0, km: 22, cross: false, far: 0,
    about: "the highest skiing, best snow and biggest views, ride up inside the mountain, long run home; open and very exposed to wind and cold",
    steps: ["Perce-Neige funicular from Val Claret, up to 3,032 m", "Three laps on the Vanoise chair, each on a different run; the cable car goes higher if it is open", "The long red Double M down to Val Claret, then the funicular again and two more Vanoise laps", "Finish with the long run home twice, first the blue way round, then the red one"],
    lunch: ["le-panoramic-la-table", "le-panoramic-la-cantine-snack"] },
  { id: "palet", group: "palet", name: "Palet and Grattalu", side: "Tignes", appeal: 58, limit: 60, top: 2700, trees: 0, km: 21, cross: false, far: 0,
    about: "wide, easy blue runs straight from the front door, good for skiing together; open slopes",
    steps: ["Tichot chair from Val Claret", "Four laps on the Grattalu chair, on wide blue runs and one red", "Tichot and four more Grattalu laps after lunch", "Bollin and Fresse chairs for a last few runs home to Val Claret"],
    lunch: ["le-bollin", "le-palet"] },
  { id: "aiguille-percee", group: "aiguille-percee", name: "Aiguille Percée, down to Les Brévières", side: "Tignes", appeal: 64, limit: 60, top: 2750, trees: 0.2, km: 22, cross: false, far: 3,
    about: "the famous rock arch and the longest descent in Tignes, ending in an old village; open at the top, trees at the bottom",
    steps: [TO_LAC, "Three laps on the Aiguille Percée chair, up at the rock arch", "Long blue and red runs down to Les Brévières for lunch", "Back up on the Brévières and Boisses gondolas and the Aiguille Rouge chair, then two Chaudannes laps", LAC_HOME + ". If legs allow, a last run off the Fresse chair"],
    lunch: ["la-sachette", "larmailly", "letoile-des-neiges", "la-bouida"] },
  { id: "le-lac", group: "le-lac", name: "Palafour and Chaudannes, above Le Lac", side: "Tignes", appeal: 57, limit: 72, top: 2450, trees: 0, km: 22, cross: false, far: 2,
    about: "shorter mid-height lifts close to the village, easy to stop at any time, lunch terrace at the top; open slopes",
    steps: [TO_LAC, "Three laps on the Palafour chair", "Three laps on the Chaudannes chair, or stop when the weather turns", LAC_HOME + ". If legs allow, a last run off the Fresse chair"],
    lunch: ["lalpage-des-chaudannes-lo-soli", "lo-soli-cantina", "le-drole-dendroit"] },
  { id: "brevieres", group: "brevieres", name: "Trees above Les Brévières", side: "Tignes", appeal: 56, limit: 72, top: 2450, trees: 0.8, km: 25, cross: false, far: 4,
    about: "low runs in the trees down to an old farming village, the most sheltered skiing in Tignes; the way there and back on skis crosses open slopes",
    steps: [TO_LAC, "Chaudannes chair, then blue and red runs down into the trees to Les Brévières", "Back up on the Brévières and Boisses gondolas and the Aiguille Rouge chair, and down again another way", "One more long lap after lunch, then up the same lifts", LAC_HOME],
    lunch: ["la-sachette", "larmailly", "letoile-des-neiges", "la-bouida"] },
  { id: "brevieres-bus", group: "brevieres", name: "Trees above Les Brévières, by free bus", side: "Tignes", appeal: 54, limit: 95, top: 2100, trees: 1, km: 7, cross: false, far: 5,
    about: "low runs in the trees down to an old farming village, the most sheltered skiing in Tignes, reached by road when the high lifts are closed",
    steps: [BUS + " to Les Boisses", "Ski down through the trees to Les Brévières", "Brévières gondola back up, about six laps", "Bus home from Les Boisses"],
    lunch: ["la-sachette", "larmailly", "letoile-des-neiges", "la-bouida"] },
  { id: "la-daille", group: "la-daille", name: "Val d’Isère: La Daille, over Tovière", side: "Val d'Isère", appeal: 60, limit: 65, top: 2700, trees: 0.6, km: 20, cross: true, far: 1,
    about: "over the ridge on skis to red and blue runs that end in the woods above La Daille",
    steps: [CROSS, "Ski down the Val d’Isère side to La Daille", "About six laps on the La Daille gondola, on a different blue or red run each time", HOME, "If legs allow, a last run off the Fresse chair"],
    lunch: ["le-trifollet-val-disere", "les-equinoxes-la-daille", "la-petite-cuisine-gare-centrale-val-disere", "la-fruitiere-val-disere"] },
  { id: "la-daille-bus", group: "la-daille", name: "Val d’Isère: La Daille woods, by free bus", side: "Val d'Isère", appeal: 56, limit: 82, top: 2400, trees: 0.85, km: 10, cross: false, far: 6,
    about: "red and blue runs through the woods off one gondola, reached by road, so it doesn't depend on the high ridge lifts",
    steps: [VAL_BUS, "La Daille gondola, then the blue Diebold or the red runs through the woods", "About five laps, with a stop at the top or the bottom of the gondola", VAL_BACK],
    lunch: ["les-equinoxes-la-daille", "le-trifollet-val-disere", "la-petite-cuisine-gare-centrale-val-disere"] },
  { id: "bellevarde", group: "bellevarde", name: "Val d’Isère: Bellevarde", side: "Val d'Isère", appeal: 66, limit: 62, top: 2800, trees: 0.1, km: 22, cross: true, far: 1,
    about: "a day trip to the big mountain next door, long red runs and wide blue ones, with the Olympic downhill as the view; open slopes",
    steps: [CROSS + ", then two laps on the Marmottes chair", "Two long red runs down to Val d’Isère, with the Olympique gondola back up", "Down to La Daille and up on its gondola", "A last Marmottes lap by mid-afternoon", HOME],
    lunch: ["les-marmottes-val-disere", "lempreinte-avaline-val-disere", "la-peau-de-vache-val-disere", "brasserie-cafe-bellevarde-val-disere"] },
  { id: "solaise", group: "solaise", name: "Val d’Isère: Solaise", side: "Val d'Isère", appeal: 66, limit: 64, top: 2560, trees: 0.1, km: 25, cross: true, far: 1,
    about: "a full day out to a sunny plateau with easy, wide runs and a lunch stop by a frozen lake; open slopes",
    steps: ["Start by 9:00: " + CROSS + ", then over Bellevarde and down to Val d’Isère", "Solaise gondola up to the plateau, and three laps on the Madeleine chair by the Ouillette lake", "Red run down to the village, and Solaise once more", "Olympique gondola back up by mid-afternoon", HOME],
    lunch: ["restaurant-refuge-de-solaise", "la-plage-de-louillette", "la-datcha-solaise", "le-petit-refuge-la-cabane-solaise"] },
  { id: "le-fornet", group: "le-fornet", name: "Val d’Isère: Le Fornet and the Iseran", side: "Val d'Isère", appeal: 64, limit: 62, top: 2800, trees: 0.4, km: 26, cross: true, far: 3,
    about: "the quietest corner of the area, high and wild, a long way from Tignes",
    steps: ["Start by 9:00: " + CROSS + ", then over Bellevarde to Val d’Isère", "Solaise gondola, down to Le Laisinant, and the Laisinant chair over to Le Fornet", "Two laps on the Vallon de l’Iseran gondola", "Start back by early afternoon on the Leissières chair, down to Val d’Isère and up on the Olympique gondola", HOME],
    lunch: ["la-cascade-pissaillas", "edelweiss-le-fornet", "le-signal-le-fornet"] },
  { id: "fornet-woods", group: "le-fornet", name: "Val d’Isère: Le Fornet woods, by free bus", side: "Val d'Isère", appeal: 56, limit: 76, top: 2330, trees: 0.7, km: 11, cross: false, far: 9,
    about: "one long run through the woods to a small quiet hamlet, reached by road; blue at the top and red lower down",
    steps: [VAL_BUS, "Free red bus from La Daille to Le Fornet, every 5 minutes", "Le Fornet cable car, then the Mangard run down through the woods, about five laps", VAL_BACK],
    lunch: ["edelweiss-le-fornet", "le-signal-le-fornet"] },
  { id: "val-claret", group: "val-claret", name: "Close to home: the Val Claret lifts", side: "Tignes", appeal: 50, limit: 78, top: 2450, trees: 0, km: 8, cross: false, far: -2,
    about: "short lifts by the front door, good for a few runs between bad spells and a warm-up at home; open slopes",
    steps: ["Bollin chair from Val Claret", "Fresse chair, then Tichot, if they are open", "A few runs at a time, and home to warm up"],
    lunch: ["le-bollin"] },
  { id: "day-off", group: "day-off", name: "Pool and spa day at Le Lac", side: "Tignes", appeal: 36, limit: 999, top: 2100, trees: 1, km: 0, cross: false, far: 0,
    about: "no skiing: sleep in, then the pool, slides, sauna and spa at Le Lagon",
    steps: ["Sleep in and check which lifts are open", "Le Lagon pool and spa at Le Lac, by the free bus; check its hours", "Long lunch in the village"],
    lunch: [] },
  { id: "val-village", group: "val-village", name: "Val d’Isère village by bus", side: "Val d'Isère", appeal: 35, limit: 999, top: 1850, trees: 1, km: 0, cross: false, far: 0,
    about: "no skiing: a walk around the old village and church, the shops, and a long lunch at the foot of the slopes",
    steps: [VAL_BUS, "Free red bus into the village", "Old village, shops and a long lunch", VAL_BACK],
    lunch: ["letincelle-val-disere", "cocorico-apres-ski-val-disere", "bananas-val-disere"] },
  { id: "tignespace", group: "tignespace", name: "Climbing and trampolines at Tignespace", side: "Tignes", appeal: 34, limit: 999, top: 2100, trees: 1, km: 0, cross: false, far: 0,
    about: "no skiing: an indoor sports hall with a climbing wall and trampolines",
    steps: ["Slow morning; check which lifts are open", "Tignespace sports hall, by the free bus; check its hours and prices", "Late lunch in the village"],
    lunch: [] },
];
const OFF = ["day-off", "val-village", "tignespace"];
export const byBus = (id: string) => ["brevieres-bus", "la-daille-bus", "fornet-woods", "val-village"].includes(id);
// Tal wants several days in Val d'Isère, so the first few picks there get a bonus on days with good weather for them.
export const VAL_DAYS = 3;
export const inVal = (id: string) => areaById(id)?.side === "Val d'Isère" && !OFF.includes(id);
const GOOD = 55, FAIR = 30; // the score from which an area makes sense that day
// What may be the pick that day. The group wants to ski out of the door and ski home, so while an area that can be reached
// on skis makes sense, a bus trip is at most the alternative. A day without skiing must beat all of those areas, and none
// of them may be much worse than the best one: going back to the trees is better than a new place in a whiteout.
export function mayPick(list: Rated[], id: string) {
  const best = Math.max(0, ...list.filter((r) => !byBus(r.id) && !OFF.includes(r.id)).map((r) => r.score)), own = list.find((r) => r.id === id)?.score ?? 0;
  if (best < FAIR) return true;
  return OFF.includes(id) ? !byBus(id) && own > best : !byBus(id) && own >= best - 12;
}
export const areaById = (id: string) => AREAS.find((a) => a.id === id);

export interface Day {
  date: string; gust_mid: number; gust_hi: number; gust70_pct: number | null; sun_h: number; vis_m: number; fresh_cm: number; snow_mid: number; snow_range: string;
  snow10_pct: number | null; feels_top: number; feels_village: number; t_top_min: number; rain_mm: number; sky: number; confidence: string;
}
const SKI = (t: string) => { const h = +t.slice(11, 13); return h >= 9 && h <= 16; };
// The numbers that matter for skiing on one day, from the village and glacier forecasts.
export function dayFacts(fc: { village: Row; summit: Row }, date: string, range: (s: Row) => string): Day | null {
  const V = fc.village, T = fc.summit, i = V.daily.time.indexOf(date);
  if (i < 0) return null;
  const at = (f: Row, k: string) => f.hourly.time.map((t: string, n: number) => (t.slice(0, 10) === date && SKI(t) ? f.hourly[k][n] : null)).filter((x: number | null) => x != null) as number[];
  const prev = new Date(Date.parse(date + "T12:00:00Z") - 864e5).toISOString().slice(0, 10);
  let fresh = 0;
  V.hourly.time.forEach((t: string, n: number) => { if ((t.slice(0, 10) === prev && +t.slice(11, 13) >= 12) || (t.slice(0, 10) === date && +t.slice(11, 13) < 10)) fresh += V.hourly.snowfall[n] ?? 0; });
  const b = V.blend?.[date], g = T.blend?.[date]?.gust, gust = T.daily.wind_gusts_10m_max[i], snow = V.daily.snowfall_sum[i] ?? 0;
  if (gust == null) return null;
  const vis = [...at(V, "visibility"), ...at(T, "visibility")].sort((x, y) => x - y), min = (a: number[]) => (a.length ? Math.min(...a) : 0);
  const r = Math.round;
  return {
    date, gust_mid: r(g?.mid ?? gust), gust_hi: r(g?.hi ?? gust), gust70_pct: g?.chance[70] ?? null, sun_h: r((V.daily.sunshine_duration[i] ?? 0) / 3600),
    vis_m: vis.length ? r(vis[Math.floor(vis.length / 4)]) : 20000, fresh_cm: r(fresh), snow_mid: r(snow), snow_range: b ? range(b.snow) : String(r(snow)), snow10_pct: b?.snow.chance[10] ?? null,
    feels_top: r(min(at(T, "apparent_temperature"))), feels_village: r(min(at(V, "apparent_temperature"))), t_top_min: r(T.daily.temperature_2m_min[i]),
    rain_mm: r(V.daily.rain_sum[i] ?? 0), sky: V.daily.weather_code[i], confidence: b?.confidence ?? "medium",
  };
}

export interface Rated { id: string; score: number; good: string[]; bad: string[] }
export function rate(d: Day): Rated[] {
  const wind = (d.gust_mid + d.gust_hi) / 2; // halfway to the upper end: closed lifts cost more than a cautious choice
  const flat = d.vis_m < 1500 || (d.snow_mid >= 5 && d.sun_h < 2);
  return AREAS.map((a) => {
    let s = a.appeal - a.far;
    const good: string[] = [], bad: string[] = [];
    if (a.steps.includes(VAL_BUS) && (d.fresh_cm >= 25 || wind >= 85)) { s -= 15; bad.push("the road to Val d'Isère may close"); }
    if (OFF.includes(a.id)) {
      if (wind >= 90) { s += 25; good.push(`gusts could reach ${d.gust_hi} km/h: most lifts may stay closed`); }
      else if (wind >= 80) s += 10;
      if (flat) { s += 6; good.push("poor visibility"); }
      if (d.sun_h >= 5) s -= 15;
      return { id: a.id, score: Math.round(s), good, bad };
    }
    if (wind > a.limit) { s -= Math.min(60, (wind - a.limit) * 1.6); bad.push(`gusts could reach ${d.gust_hi} km/h, which may stop its lifts`); }
    else if (wind >= 45) (a.limit >= 72 ? good : bad).push(a.limit >= 72 ? "its lifts are among the last to stop in wind" : "windy, but its lifts should still run");
    else good.push("calm enough for its lifts");
    if (a.cross && wind > 58) { s -= (wind - 58) * 0.8; bad.push("the crossing from Tignes may close, which means a long taxi home"); }
    if (flat) { s -= 36 * (1 - a.trees); (a.trees >= 0.5 ? good : bad).push(a.trees >= 0.5 ? "trees help you see in flat light" : "few or no trees, hard to see in cloud and snow"); }
    if (flat && a.cross && a.trees < 0.5) { s -= 15; bad.push("a long way from home across open slopes in poor visibility"); }
    if (d.sun_h >= 3) { s += Math.min(8, d.sun_h) * 2 * (1 - a.trees / 2); good.push(`${d.sun_h} h of sun`); }
    if (d.fresh_cm >= 5) { s += Math.min(10, d.fresh_cm / 2); good.push(`about ${d.fresh_cm} cm of new snow`); }
    if (d.fresh_cm >= 25 && a.trees < 0.5) { s -= 12; bad.push("after this much snow, high slopes often open late or stay shut"); }
    const feels = d.feels_village + (d.feels_top - d.feels_village) * Math.max(0, Math.min(1.3, (a.top - 2100) / 900));
    if (feels < -18) { s -= (-18 - feels) * 1.5; bad.push(`feels like ${Math.round(feels)}° at the top`); }
    if (d.rain_mm >= 2 && a.top <= 2100) { s -= 25; bad.push("rain low down"); }
    return { id: a.id, score: Math.round(s), good, bad };
  }).sort((x, y) => y.score - x.score);
}
// What the model may choose from: the best six that make sense that day, never fewer than two, and on a bad day
// (when a day without skiing scores well) all three ideas for that as well.
export function shortlist(d: Day): Rated[] {
  const all = rate(d), ski = all.filter((r) => !OFF.includes(r.id)), off = all.filter((r) => OFF.includes(r.id) && r.score >= 36);
  const list = ski.filter((r, i) => i < 2 || (i < 6 && r.score >= FAIR));
  // Bus trips must not crowd out the areas they may not replace.
  for (const r of ski.filter((x) => !byBus(x.id) && x.score >= FAIR).slice(0, 4)) if (!list.includes(r)) list.push(r);
  return [...list, ...off].sort((x, y) => y.score - x.score);
}

// The week as a whole: the best total score when going back to the same place costs points. Used as the suggestion for
// the model, as the limit on how often it may repeat a place, and as the plan itself when the model fails.
// before: places already skied on earlier days. now: what the group sees at the moment, slightly preferred.
// fixed: picks that are already settled (the model's good days, when another day needs the rules).
export interface Choice { pick: string; alternative: string }
export const groupOf = (id: string) => areaById(id)!.group;
export function spread(days: Rated[][], before: string[] = [], now: (string | undefined)[] = [], fixed: (string | undefined)[] = []): Choice[] {
  let best: Rated[] = [], top = -Infinity;
  const go = (i: number, sum: number, path: Rated[], seen: string[]) => {
    if (i === days.length) { if (sum > top) { top = sum; best = path; } return; }
    for (const r of days[i]) {
      if (fixed[i] ? fixed[i] !== r.id : !mayPick(days[i], r.id)) continue;
      const g = groupOf(r.id), n = seen.filter((x) => x === g).length;
      go(i + 1, sum + r.score - n * 16 + (now[i] === r.id ? 3 : 0) - (OFF.includes(r.id) ? 10 : 0)
        + (inVal(r.id) && r.score >= GOOD && before.filter(inVal).length + path.filter((x) => inVal(x.id)).length < VAL_DAYS ? 8 : 0), [...path, r], [...seen, g]);
    }
  };
  go(0, 0, [], before.map(groupOf));
  const used: string[] = [];
  return best.map((p, i) => {
    const cost = (r: Rated) => r.score - used.filter((x) => x === groupOf(r.id)).length * 16 - (best.some((b, n) => Math.abs(n - i) < 2 && groupOf(b.id) === groupOf(r.id)) ? 8 : 0)
      + (areaById(r.id)!.limit > areaById(p.id)!.limit ? 6 : 0); // a backup that copes with more wind than the pick
    const alt = days[i].filter((r) => groupOf(r.id) !== groupOf(p.id)).sort((x, y) => cost(y) - cost(x))[0] ?? days[i].find((r) => r.id !== p.id)!;
    used.push(groupOf(alt.id));
    return { pick: p.id, alternative: alt.id };
  });
}
// Days whose pick, or alternative, goes back to a place more often than it has to (compared with the suggestion).
export function repeats(week: (Choice | undefined)[], plan: Choice[], before: string[] = []): number[] {
  const bad: number[] = [];
  for (const k of ["pick", "alternative"] as const) {
    const count = (c: (Choice | undefined)[]) => c.reduce((m, x) => { if (x) m[groupOf(x[k])] = (m[groupOf(x[k])] ?? 0) + 1; return m; }, (k === "pick" ? before : []).reduce((m, x) => { m[groupOf(x)] = (m[groupOf(x)] ?? 0) + 1; return m; }, {} as Record<string, number>));
    const max = Math.max(k === "pick" ? 1 : 2, ...Object.values(count(plan))), seen = count([]);
    week.forEach((x, i) => { if (x && (seen[groupOf(x[k])] = (seen[groupOf(x[k])] ?? 0) + 1) > max && !bad.includes(i)) bad.push(i); });
  }
  return bad;
}

// Three lunch places in the area: ones not suggested yet this week first, then well rated, and at least one cheaper one.
export function lunches(id: string, rest: Row[], home: Row | null, used: string[]) {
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
// One side of a saved day (the pick or the alternative), as the page shows it.
export const side = (id: string, rest: Row[], home: Row | null, used: string[]) => ({ id, name: areaById(id)!.name, km: areaById(id)!.km, steps: areaById(id)!.steps, lunch: lunches(id, rest, home, used) });
