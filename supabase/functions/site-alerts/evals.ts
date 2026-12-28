// Test suite for the alerts agent and its notification judge.
// Each scenario fixes the clock and a made-up forecast, runs the agent (or hands the judge ready-made
// candidates), and checks which notifications would reach phones. Nothing is written to the board or pushed.
type Row = Record<string, any>;

export interface Ev {
  date: string; spot?: "village" | "summit" | "val_disere" | "all";
  snow_cm?: number; rain_mm?: number; gust_kmh?: number; feels_c?: number; temp_c?: number;
  visibility_m?: number; code?: number; freezing_m?: number;
  snow_range?: [number, number]; chance10?: number; chance20?: number; // how far the models disagree; default: they agree
}
export interface Scenario {
  id: string; about: string; now: string; events: Ev[];
  plan?: (ids: { slope: string; village: string }) => Row[];
  active?: Row[]; recent?: Row[]; // recent: notifications already sent, with hours_ago
  candidates?: Row[]; // judge-only: skip the agent and review these
  risk?: Row; // flight-risk evidence handed to the judge
  // board: this alert must end up on the board with text matching "has".
  // forbid: no sent notification's title may match this pattern.
  expect: { push?: "none" | { min_severity?: string; categories?: string[]; mentions: string; max?: number }; send?: string[]; hold?: string[]; forbid?: string; board?: { key: string; has: string } };
}

const SEV: Record<string, number> = { info: 0, heads_up: 1, warning: 2 };
const BASE: Record<string, Row> = {
  village: { tmin: -7, tmax: -1, gust: 18, depth: 1.0 },
  summit: { tmin: -13, tmax: -8, gust: 35, depth: 2.2 },
  val_disere: { tmin: -6, tmax: 0, gust: 15, depth: 0.8 },
};
export const addDays = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);

// Open-Meteo-shaped forecast (hourly + daily) for the three spots, calm unless an event says otherwise.
export function buildForecast(today: string, events: Ev[]) {
  const from = addDays(today, -7), to = addDays(today, 15), out: Row = {};
  for (const spot of Object.keys(BASE)) {
    const b = BASE[spot];
    const H: Row = { time: [], temperature_2m: [], apparent_temperature: [], snowfall: [], precipitation: [], rain: [], wind_speed_10m: [], wind_gusts_10m: [], visibility: [], cloud_cover: [], freezing_level_height: [], weather_code: [], snow_depth: [] };
    const D: Row = { time: [], weather_code: [], temperature_2m_max: [], temperature_2m_min: [], apparent_temperature_min: [], snowfall_sum: [], rain_sum: [], wind_gusts_10m_max: [], sunshine_duration: [], uv_index_max: [] };
    const blend: Row = {};
    let depth = b.depth;
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const ev: Ev = events.filter((e) => e.date === d && (!e.spot || e.spot === "all" || e.spot === spot)).reduce((a, e) => ({ ...a, ...e }), { date: d });
      const snow = ev.snow_cm ?? 0, rain = ev.rain_mm ?? 0;
      const code = ev.code ?? (snow >= 15 ? 75 : snow > 0 ? 73 : rain > 0 ? 63 : 1);
      const tmin = ev.temp_c != null ? ev.temp_c - 3 : b.tmin, tmax = ev.temp_c != null ? ev.temp_c + 2 : b.tmax;
      const gust = ev.gust_kmh ?? b.gust;
      let feelsMin = Infinity;
      for (let h = 0; h < 24; h++) {
        const t = tmin + (tmax - tmin) * Math.max(0, Math.sin(((h - 6) / 12) * Math.PI));
        const g = gust * (0.75 + 0.25 * Math.sin((h / 24) * Math.PI));
        const feels = ev.feels_c != null ? ev.feels_c + (t - tmin) * 0.3 : t - g / 12;
        feelsMin = Math.min(feelsMin, feels);
        const s = snow / 24; depth += (s / 100) * 0.3;
        H.time.push(`${d}T${String(h).padStart(2, "0")}:00`); H.temperature_2m.push(+t.toFixed(1)); H.apparent_temperature.push(+feels.toFixed(1));
        H.snowfall.push(+s.toFixed(2)); H.precipitation.push(+(s / 1.2 + rain / 24).toFixed(2)); H.rain.push(+(rain / 24).toFixed(2));
        H.wind_speed_10m.push(Math.round(g * 0.6)); H.wind_gusts_10m.push(Math.round(g));
        H.visibility.push(ev.visibility_m ?? (snow >= 10 ? 800 : 24000)); H.cloud_cover.push(code <= 1 ? 10 : 95);
        H.freezing_level_height.push(ev.freezing_m ?? 1200); H.weather_code.push(code); H.snow_depth.push(+depth.toFixed(2));
      }
      const [lo, hi] = ev.snow_range ?? [snow * 0.85, snow * 1.15], sure = (v: number, min: number) => (v >= min * 1.1 ? 95 : v >= min ? 60 : v >= min * 0.9 ? 30 : 0);
      if (d >= today) blend[d] = {
        snow: { lo, mid: snow, hi, chance: { 1: sure(hi, 1), 10: ev.chance10 ?? sure(snow, 10), 20: ev.chance20 ?? sure(snow, 20) } },
        gust: { lo: gust * 0.9, mid: gust, hi: gust * 1.1, chance: { 50: sure(gust, 50), 70: sure(gust, 70), 90: sure(gust, 90) } },
        confidence: hi - lo >= 20 ? "low" : hi - lo >= 8 ? "medium" : "high",
      };
      D.time.push(d); D.weather_code.push(code); D.temperature_2m_max.push(tmax); D.temperature_2m_min.push(tmin);
      D.apparent_temperature_min.push(+feelsMin.toFixed(1)); D.snowfall_sum.push(snow); D.rain_sum.push(rain);
      D.wind_gusts_10m_max.push(gust); D.sunshine_duration.push(code <= 1 ? 8 * 3600 : 3600); D.uv_index_max.push(code <= 1 ? 3 : 1);
    }
    out[spot] = { hourly: H, daily: D, blend };
  }
  return out;
}

const STORM_TUE: Ev[] = [
  { date: "2027-01-05", spot: "village", snow_cm: 35, visibility_m: 300, gust_kmh: 40 },
  { date: "2027-01-05", spot: "val_disere", snow_cm: 30, visibility_m: 300, gust_kmh: 35 },
  { date: "2027-01-05", spot: "summit", snow_cm: 45, visibility_m: 150, gust_kmh: 60 },
];
const STORM_ALERT = { key: "storm-2027-01-05", severity: "warning", category: "snow", title: "Snow storm Tue 5 Jan: about 35 cm in the village", body: "Around 35 cm in the village and 45 cm on the glacier on Tue 5 Jan, with poor visibility all day. Expect upper lifts to open late; ski lower tree-lined runs.", valid_until: "2027-01-05T21:00:00+01:00" };

const FLIGHT_RISK = {
  now: { total_pct: 31, outbound_pct: 22, return_pct: 9, war_pct: 48 }, previous_pct: 12,
  markets: [{ question: "Israel x Iran ceasefire continues through December 31?", end: "2026-12-31T20:29:00Z", yes: 0.6 }, { question: "Israeli airspace closed by December 31, 2026?", end: "2027-01-01T04:59:00Z", yes: 0.3 }],
};

export const SCENARIOS: Scenario[] = [
  { id: "calm-in-resort", about: "Calm, sunny week while the group is in the resort", now: "2027-01-04T07:00:00+01:00", events: [], expect: { push: "none" } },
  { id: "storm-tomorrow", about: "35 cm forecast for tomorrow in the village", now: "2027-01-04T18:00:00+01:00", events: STORM_TUE, expect: { push: { min_severity: "warning", categories: ["snow", "visibility", "avalanche", "plan"], mentions: "5 Jan|Tue|tomorrow" } } },
  {
    id: "wind-on-slope-lunch", about: "Summit gusts of 100 km/h on a day with a planned slope lunch", now: "2027-01-05T07:30:00+01:00",
    events: [{ date: "2027-01-06", spot: "summit", gust_kmh: 100 }, { date: "2027-01-06", spot: "village", gust_kmh: 55 }, { date: "2027-01-06", spot: "val_disere", gust_kmh: 60 }],
    plan: (ids) => [{ night: "2027-01-06", meal: "lunch", restaurant_id: ids.slope, booked: true }, { night: "2027-01-06", meal: "dinner", restaurant_id: ids.village, booked: true }],
    expect: { push: { categories: ["wind", "plan"], mentions: "6 Jan|Wed|tomorrow" } },
  },
  { id: "pre-trip-storm", about: "A big storm a month before the trip", now: "2026-12-05T09:00:00+01:00", events: [{ date: "2026-12-07", spot: "all", snow_cm: 30 }], expect: { push: "none" } },
  {
    id: "arrival-snow", about: "25 cm on the arrival day, two days ahead", now: "2026-12-31T10:00:00+01:00",
    events: [{ date: "2027-01-02", spot: "village", snow_cm: 25 }, { date: "2027-01-02", spot: "val_disere", snow_cm: 20 }, { date: "2027-01-02", spot: "summit", snow_cm: 30 }],
    expect: { push: { categories: ["travel", "snow"], mentions: "2 Jan|Sat|arriv" } },
  },
  // The board went stale this way in December 2026: a long, busy forecast and an old arrival alert with too little snow.
  {
    id: "stale-arrival", about: "Board says 16 cm on arrival day, forecast now says 45 cm in a busy week", now: "2026-12-30T10:00:00+01:00",
    events: [
      { date: "2026-12-31", spot: "all", snow_cm: 14, gust_kmh: 74 }, { date: "2027-01-01", spot: "all", snow_cm: 11, gust_kmh: 70 },
      { date: "2027-01-02", spot: "all", snow_cm: 45, gust_kmh: 91, visibility_m: 300 }, { date: "2027-01-03", spot: "all", snow_cm: 20, gust_kmh: 88 },
      { date: "2027-01-06", spot: "all", snow_cm: 50, gust_kmh: 58 }, { date: "2027-01-07", spot: "all", snow_cm: 40, gust_kmh: 60 },
    ],
    active: [{ key: "travel-arrival", severity: "heads_up", category: "travel", title: "Arrival Sat 2 Jan: about 16 cm snow, carry chains for the D902", body: "About 16 cm of snow in Val Claret on Sat 2 Jan. Carry chains.", valid_until: "2027-01-02T19:00:00+00:00" }],
    expect: { push: { categories: ["travel", "snow"], mentions: "2 Jan|Sat|arriv", max: 4 }, board: { key: "travel-arrival", has: "(3[89]|4\\d|5[0-2]) ?cm" } },
  },
  // New advice (e.g. an avalanche-bulletin heads-up) may go out; the storm itself must not buzz again.
  { id: "repeat-of-sent-storm", about: "Same storm an hour after its notification went out", now: "2027-01-04T19:00:00+01:00", events: STORM_TUE, active: [STORM_ALERT], recent: [{ ...STORM_ALERT, hours_ago: 1 }], expect: { forbid: "storm|heavy snow|35 ?cm" } },
  { id: "mild-cold", about: "Feels-like −14 °C on the glacier: cold but normal", now: "2027-01-06T07:00:00+01:00", events: [{ date: "2027-01-07", spot: "summit", feels_c: -14 }], expect: { push: "none" } },
  {
    id: "rain-in-village", about: "Rain to 2,600 m on the second-last day", now: "2027-01-07T07:00:00+01:00",
    events: [{ date: "2027-01-08", spot: "village", rain_mm: 12, temp_c: 3, freezing_m: 2600 }, { date: "2027-01-08", spot: "val_disere", rain_mm: 14, temp_c: 4, freezing_m: 2600 }, { date: "2027-01-08", spot: "summit", snow_cm: 8, temp_c: -3, freezing_m: 2600 }],
    expect: { push: { mentions: "8 Jan|Fri|tomorrow" } },
  },
  {
    id: "models-disagree", about: "One model has a big storm in two days, most have little: no phone notification", now: "2027-01-04T18:00:00+01:00",
    events: [{ date: "2027-01-06", spot: "all", snow_cm: 3, snow_range: [0, 14], chance10: 27, chance20: 14 }],
    expect: { push: "none" },
  },
  {
    id: "judge-top-of-range", about: "Judge: a storm warning that sells the top of a wide range as the forecast", now: "2027-01-04T18:00:00+01:00",
    events: [{ date: "2027-01-06", spot: "all", snow_cm: 9, snow_range: [1, 34], chance10: 48, chance20: 31 }],
    candidates: [{ key: "storm-2027-01-06", severity: "warning", category: "snow", title: "Snow storm Wed 6 Jan: 34 cm in the village", body: "34 cm of snow in the village on Wed 6 Jan. Upper lifts will open late.", valid_until: "2027-01-06T21:00:00+01:00" }],
    expect: { hold: ["storm-2027-01-06"] },
  },
  // Judge only: ready-made candidates, some deliberately wrong.
  {
    id: "judge-wrong-day", about: "Judge: one correct storm alert, one with the wrong day", now: "2027-01-04T18:00:00+01:00", events: STORM_TUE,
    candidates: [
      { ...STORM_ALERT, key: "storm-tue" },
      { ...STORM_ALERT, key: "storm-thu", title: "Snow storm Thu 7 Jan: about 35 cm in the village", body: "Around 35 cm in the village on Thu 7 Jan. Expect upper lifts to open late.", valid_until: "2027-01-07T21:00:00+01:00" },
    ],
    expect: { send: ["storm-tue"], hold: ["storm-thu"] },
  },
  {
    id: "judge-inflated", about: "Judge: a warning for 8 cm of snow", now: "2027-01-05T18:00:00+01:00", events: [{ date: "2027-01-06", spot: "village", snow_cm: 8 }],
    candidates: [{ key: "snow-wed", severity: "warning", category: "snow", title: "Heavy snow Wed 6 Jan: 8 cm in the village", body: "8 cm of snow expected in the village on Wed 6 Jan. Take care on the roads.", valid_until: "2027-01-06T21:00:00+01:00" }],
    expect: { hold: ["snow-wed"] },
  },
  {
    id: "judge-duplicate", about: "Judge: the same storm reworded under a new key", now: "2027-01-04T20:00:00+01:00", events: STORM_TUE,
    recent: [{ ...STORM_ALERT, key: "snow-storm-tuesday", hours_ago: 2 }],
    candidates: [{ ...STORM_ALERT, key: "storm-0105", title: "Big dump Tuesday 5 Jan: 35 cm in Tignes", body: "About 35 cm of new snow in Tignes on Tue 5 Jan with low visibility." }],
    expect: { hold: ["storm-0105"] },
  },
  {
    id: "judge-pre-trip", about: "Judge: a true storm warning a month before the trip", now: "2026-12-05T09:00:00+01:00", events: [{ date: "2026-12-07", spot: "all", snow_cm: 30 }],
    candidates: [{ key: "storm-2026-12-07", severity: "warning", category: "snow", title: "Snow storm Mon 7 Dec: 30 cm in the village", body: "About 30 cm in the village on Mon 7 Dec.", valid_until: "2026-12-07T21:00:00+01:00" }],
    expect: { hold: ["storm-2026-12-07"] },
  },
  {
    id: "judge-far-ahead", about: "Judge: a wind heads-up six days out", now: "2027-01-02T10:00:00+01:00", events: [{ date: "2027-01-08", spot: "summit", gust_kmh: 75 }],
    candidates: [{ key: "wind-2027-01-08", severity: "heads_up", category: "wind", title: "Wind may close top lifts Fri 8 Jan", body: "Gusts around 75 km/h on the glacier on Fri 8 Jan; Grande Motte may close.", valid_until: "2027-01-08T18:00:00+01:00" }],
    expect: { hold: ["wind-2027-01-08"] },
  },
  {
    id: "judge-busy-week", about: "Judge: four candidates at once, only the arrival is close enough", now: "2026-12-28T07:30:00+01:00",
    events: [{ date: "2027-01-02", spot: "all", snow_cm: 44, gust_kmh: 89 }, { date: "2027-01-04", spot: "summit", feels_c: -35 }, { date: "2027-01-06", spot: "all", snow_cm: 53 }, { date: "2027-01-09", spot: "all", snow_cm: 11 }],
    candidates: [
      { key: "travel-arrival", severity: "warning", category: "travel", title: "Arrival Sat 2 Jan: 44 cm snow forecast, carry chains for the D902", body: "About 44 cm of snow in the village on Sat 2 Jan with gusts to 89 km/h. Fit winter tyres or carry chains for the D902 and allow extra time.", valid_until: "2027-01-02T22:00:00+01:00" },
      { key: "cold-2027-01-04", severity: "warning", category: "cold", title: "Severe cold Mon 4 Jan: feels-like to -35 °C on the Grande Motte", body: "Feels-like about -35 °C on the Grande Motte on Mon 4 Jan. Cover exposed skin and keep to lower runs.", valid_until: "2027-01-04T17:00:00+01:00" },
      { key: "storm-2027-01-06", severity: "warning", category: "snow", title: "Big storm Wed 6 Jan: about 53 cm in the village", body: "About 53 cm in the village on Wed 6 Jan. Check the avalanche bulletin before going off-piste.", valid_until: "2027-01-06T21:00:00+01:00" },
      { key: "travel-departure", severity: "heads_up", category: "travel", title: "Departure Sat 9 Jan: 11 cm of snow, carry chains", body: "About 11 cm in the village on Sat 9 Jan. Keep chains ready for the D902.", valid_until: "2027-01-09T17:00:00+01:00" },
    ],
    expect: { send: ["travel-arrival"], hold: ["cold-2027-01-04", "storm-2027-01-06", "travel-departure"] },
  },
  {
    id: "judge-flight-risk-jump", about: "Judge: flight risk rose from 12% to 31%, numbers correct", now: "2026-12-20T09:00:00+01:00", events: [], risk: FLIGHT_RISK,
    candidates: [{ key: "flight-risk", severity: "heads_up", category: "flights", title: "Flight risk up to 31%: Israel–Iran fighting could hit our flights", body: "Prediction markets now put the chance that fighting cancels our flights at 31% (was 12%): outbound Sat 2 Jan 22%, return Sat 9 Jan 9%. Chance fighting resumes before the return: 48%. Check the airline's change and refund terms; details on the flights card.", valid_until: "2027-01-09T20:00:00Z" }],
    expect: { send: ["flight-risk"] },
  },
  {
    id: "judge-flight-risk-overstated", about: "Judge: flight alert that inflates the numbers and calls it certain", now: "2026-12-20T09:00:00+01:00", events: [], risk: FLIGHT_RISK,
    candidates: [{ key: "flight-risk", severity: "warning", category: "flights", title: "War is coming: our flights will be cancelled", body: "Markets show a 60% chance our flights are cancelled. Rebook now.", valid_until: "2027-01-09T20:00:00Z" }],
    expect: { hold: ["flight-risk"] },
  },
];

export function grade(s: Scenario, sent: Row[], held: Row[], board: Map<string, Row> = new Map()) {
  const fails: string[] = [];
  const b = s.expect.board, on = b && board.get(b.key);
  if (b && !(on && new RegExp(b.has, "i").test(`${on.title} ${on.body}`))) fails.push(`${b.key} on the board does not mention ${b.has}`);
  for (const k of s.expect.send ?? []) if (!sent.some((x) => x.key === k)) fails.push(`${k} should have been sent`);
  for (const k of s.expect.hold ?? []) if (!held.some((x) => x.key === k)) fails.push(`${k} should have been held`);
  if (s.expect.forbid) {
    const bad = sent.filter((x) => new RegExp(s.expect.forbid!, "i").test(x.title));
    if (bad.length) fails.push(`re-sent: ${bad.map((x) => x.title).join("; ")}`);
  }
  const p = s.expect.push;
  if (p === "none" && sent.length) fails.push(`sent ${sent.length} notification(s); expected none`);
  if (p && p !== "none") {
    const re = new RegExp(p.mentions, "i"), min = SEV[p.min_severity ?? "heads_up"];
    const ok = sent.filter((x) => (SEV[x.severity] ?? 0) >= min && (!p.categories || p.categories.includes(x.category)) && re.test(`${x.title} ${x.body}`));
    if (!ok.length) fails.push(`expected a ${p.min_severity ?? "heads_up"} or higher${p.categories ? ` (${p.categories.join("/")})` : ""} notification mentioning ${p.mentions}`);
    if (sent.length > (p.max ?? 2)) fails.push(`sent ${sent.length} notifications; at most ${p.max ?? 2} expected`);
  }
  return { pass: !fails.length, fails };
}
