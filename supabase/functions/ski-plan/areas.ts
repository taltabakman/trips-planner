// The ski areas the plan can choose from, and the free part of the choice: plain rules that turn a day's forecast into
// a score per area. Only the best few go to the model, so it can't invent an area, a lift or a restaurant.
// Lift connections were checked against the OpenStreetMap data in build/slopes; `limit` is a rule of thumb for the
// glacier gust (km/h) at which the area's main lifts may stop, not a figure from the resort.
// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;

export interface Area {
  id: string; name: string; side: string; appeal: number; limit: number; top: number; trees: number; cross: boolean; far: number;
  about: string; steps: string[]; lunch: string[];
}
const BUS = "Free ski bus from Val Claret";
const CROSS = "Tufs chair from Val Claret to Tovière";
const HOME = "Home on the Tommeuses chair over Tovière. Check when it closes and don’t miss it.";
export const AREAS: Area[] = [
  { id: "grande-motte", name: "Grande Motte glacier", side: "Tignes", appeal: 64, limit: 50, top: 3450, trees: 0, cross: false, far: 0,
    about: "the highest skiing, best snow and views, open and very exposed to wind and cold",
    steps: ["Perce-Neige funicular from Val Claret, up to 3,032 m", "Blue and red runs on the glacier; the cable car goes higher if it is open", "Long run back down to Val Claret"],
    lunch: ["le-panoramic-la-table", "le-panoramic-la-cantine-snack"] },
  { id: "palet", name: "Palet and Grattalu", side: "Tignes", appeal: 58, limit: 60, top: 2700, trees: 0, cross: false, far: 0,
    about: "wide, easy blue runs above Val Claret, open slopes",
    steps: ["Tichot chair from Val Claret", "Grattalu chair for wide blue runs, Col des Vés for steeper ones", "Ski back down to Val Claret"],
    lunch: ["le-bollin", "le-palet"] },
  { id: "aiguille-percee", name: "Aiguille Percée, down to Les Brévières", side: "Tignes", appeal: 64, limit: 60, top: 2750, trees: 0.2, cross: false, far: 3,
    about: "the rock arch and the longest descent in Tignes, open at the top and in trees at the bottom",
    steps: [BUS + " to Le Lac, then the Palafour chair", "Aiguille Percée chair to the rock arch", "Long blue and red runs down to Les Brévières for lunch", "Back up on the Brévières and Boisses gondolas, then the Aiguille Rouge chair"],
    lunch: ["la-sachette", "larmailly", "letoile-des-neiges"] },
  { id: "le-lac", name: "Palafour and Chaudannes, above Le Lac", side: "Tignes", appeal: 57, limit: 72, top: 2450, trees: 0, cross: false, far: 2,
    about: "shorter mid-height lifts close to the village, easy to stop at any time, open slopes",
    steps: [BUS + " to Le Lac", "Palafour chair for a warm-up, then the Chaudannes chair", "Stay on these lifts, or stop when the weather turns"],
    lunch: ["lalpage-des-chaudannes-lo-soli", "lo-soli-cantina", "le-drole-dendroit"] },
  { id: "brevieres", name: "Trees above Les Brévières", side: "Tignes", appeal: 54, limit: 95, top: 2100, trees: 1, cross: false, far: 5,
    about: "low runs in the trees, the most sheltered skiing in Tignes and the easiest place to see in snowfall",
    steps: [BUS + " to Les Boisses", "Ski down through the trees to Les Brévières", "Brévières gondola back up, and repeat", "Bus home from Les Boisses"],
    lunch: ["la-sachette", "larmailly", "letoile-des-neiges", "la-bouida"] },
  { id: "la-daille", name: "Tovière and the La Daille woods", side: "Val d'Isère", appeal: 60, limit: 65, top: 2700, trees: 0.6, cross: true, far: 4,
    about: "over the ridge to red and blue runs that end in the woods above La Daille",
    steps: [CROSS, "Ski down the Val d’Isère side to the top of the La Daille gondola", "Red and blue runs through the woods; ride the gondola back up", HOME],
    lunch: ["le-trifollet-val-disere", "les-equinoxes-la-daille", "la-petite-cuisine-gare-centrale-val-disere", "la-fruitiere-val-disere"] },
  { id: "bellevarde-solaise", name: "Val d’Isère: Bellevarde and Solaise", side: "Val d'Isère", appeal: 67, limit: 62, top: 2800, trees: 0.1, cross: true, far: 6,
    about: "a full day out over two mountains with the widest choice of runs, open slopes",
    steps: [CROSS + ", then down to the Marmottes Express", "Bellevarde in the morning, then down to Val d’Isère", "Solaise gondola for the middle of the day", "Olympique gondola back up by mid-afternoon", HOME],
    lunch: ["restaurant-refuge-de-solaise", "la-plage-de-louillette", "la-peau-de-vache-val-disere", "les-marmottes-val-disere"] },
  { id: "le-fornet", name: "Le Fornet", side: "Val d'Isère", appeal: 61, limit: 62, top: 2800, trees: 0.4, cross: true, far: 10,
    about: "the quietest corner of the area, a long way from Tignes, with some trees low down",
    steps: ["Leave early: " + CROSS + ", then over Bellevarde to Val d’Isère", "Free bus to Le Fornet and the cable car up", "Vallon de l’Iseran gondola for the high runs", "Start back by early afternoon", HOME],
    lunch: ["la-cascade-pissaillas", "edelweiss-le-fornet", "le-signal-le-fornet"] },
  { id: "val-claret", name: "Close to home: the Val Claret lifts", side: "Tignes", appeal: 50, limit: 78, top: 2450, trees: 0, cross: false, far: -2,
    about: "short lifts by the front door, good for a few runs between bad spells, open slopes",
    steps: ["Bollin chair from Val Claret", "Fresse or Tichot chair if they are open", "A few runs at a time, and home to warm up"],
    lunch: ["le-bollin"] },
  { id: "day-off", name: "A day off the mountain", side: "Tignes", appeal: 36, limit: 999, top: 2100, trees: 1, cross: false, far: 0,
    about: "no skiing: sleep in, the pool at Le Lac, a long lunch in the village",
    steps: ["Sleep in and check which lifts are open", "Swimming pool and spa at Le Lac, by the free bus", "Long lunch in the village"],
    lunch: [] },
];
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
    if (a.id === "day-off") {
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
    if (flat) { s -= 30 * (1 - a.trees); (a.trees >= 0.5 ? good : bad).push(a.trees >= 0.5 ? "trees help you see in flat light" : "few or no trees, hard to see in cloud and snow"); }
    if (d.sun_h >= 3) { s += Math.min(8, d.sun_h) * 2 * (1 - a.trees / 2); good.push(`${d.sun_h} h of sun`); }
    if (d.fresh_cm >= 5) { s += Math.min(10, d.fresh_cm / 2); good.push(`about ${d.fresh_cm} cm of new snow`); }
    if (d.fresh_cm >= 25 && a.trees < 0.5) { s -= 12; bad.push("after this much snow, high slopes often open late or stay shut"); }
    const feels = d.feels_village + (d.feels_top - d.feels_village) * Math.max(0, Math.min(1.3, (a.top - 2100) / 900));
    if (feels < -18) { s -= (-18 - feels) * 1.5; bad.push(`feels like ${Math.round(feels)}° at the top`); }
    if (d.rain_mm >= 2 && a.top <= 2100) { s -= 25; bad.push("rain low down"); }
    return { id: a.id, score: Math.round(s), good, bad };
  }).sort((x, y) => y.score - x.score);
}
// What the model may choose from: the best four, without the ones that make no sense that day, but never fewer than two.
export const shortlist = (d: Day) => rate(d).filter((r, i) => i < 2 || (i < 4 && r.score >= 25));
