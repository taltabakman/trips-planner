// Multi-model snow and wind forecast, shared by the page (script tag) and the site-alerts function
// (supabase/functions/_shared/blend.js is a link to this file). Plain JavaScript, no imports.
//
// One weather model gives one number; for the mountains the models often disagree widely. This pools three ensembles
// (the same model run 31-51 times from slightly different starts) with six single models, and turns them into a
// likely range (3 in 5 chance, from the 20th to the 80th percentile), a middle value and chances.
(() => {
  const ENS = ["ecmwf_ifs025", "gfs_seamless", "icon_seamless"];
  const DET = ["ecmwf_ifs", "gfs_seamless", "icon_seamless", "gem_seamless", "meteofrance_seamless", "ukmo_seamless"];
  // The coarse American and Canadian models smooth the Alps away: they give the glacier valley-level gusts.
  const NO_GUSTS = /gfs|gefs|gem/;
  const VARS = { snow: "snowfall_sum", gust: "wind_gusts_10m_max" };
  const SNOWY = (c) => (c >= 71 && c <= 77) || c === 85 || c === 86;

  const get = async (host, spots, models) => {
    const p = new URLSearchParams({
      latitude: spots.map((s) => s.lat).join(","), longitude: spots.map((s) => s.lng).join(","), elevation: spots.map((s) => s.elev).join(","),
      daily: Object.values(VARS).join(","), timezone: "Europe/Paris", forecast_days: "16", models: models.join(","),
    });
    const r = await fetch(`https://${host}?${p}`, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error("blend " + r.status);
    const d = await r.json();
    return Array.isArray(d) ? d : [d];
  };

  // Values of one variable on one day with their weights. Each ensemble weighs 1 in all; a single model weighs 1/2 for
  // the first four days, where fine-grained models do best, and 1/4 later.
  function samples(ens, det, name, i, date) {
    const out = [], groups = {};
    for (const [src, single] of [[ens, false], [det, true]]) {
      const j = src.time.indexOf(date);
      if (j < 0) continue;
      for (const k of Object.keys(src)) {
        if (!k.startsWith(name) || src[k][j] == null) continue;
        const model = k.slice(name.length).replace(/_member\d+/, "");
        if (name === VARS.gust && NO_GUSTS.test(model)) continue;
        if (single) out.push([src[k][j], i < 4 ? 0.5 : 0.25]);
        else (groups[model] ??= []).push(src[k][j]);
      }
    }
    for (const g of Object.values(groups)) for (const v of g) out.push([v, 1 / g.length]);
    return out.sort((a, b) => a[0] - b[0]);
  }
  function stats(s, limits) {
    if (s.length < 10) return null; // no ensemble reaches this day
    const total = s.reduce((a, x) => a + x[1], 0);
    const q = (p) => { let c = 0; for (const [v, w] of s) { c += w; if (c >= p * total) return v; } return s[s.length - 1][0]; };
    const chance = (min) => Math.round(100 * s.reduce((a, [v, w]) => a + (v >= min ? w : 0), 0) / total);
    return { lo: q(0.2), mid: q(0.5), hi: q(0.8), chance: Object.fromEntries(limits.map((l) => [l, chance(l)])) };
  }
  function confidence(lead, snow, gust) {
    const s = snow ? snow.hi - snow.lo : 0, g = gust ? gust.hi - gust.lo : 0;
    return lead >= 8 || s >= 20 || g >= 40 ? "low" : lead >= 5 || s >= 8 || g >= 22 ? "medium" : "high";
  }
  function combine(ens, det) {
    return ens.map((e, n) => Object.fromEntries(e.daily.time.map((date, i) => {
      const of = (name, limits) => stats(samples(e.daily, det[n]?.daily ?? { time: [] }, name, i, date), limits);
      const snow = of(VARS.snow, [1, 10, 20]), gust = of(VARS.gust, [50, 70, 90]);
      return [date, { snow, gust, confidence: confidence(i, snow, gust) }];
    }).filter(([, d]) => d.snow)));
  }
  // One { date: day } object per spot. The single models are optional; without the ensembles there is no blend.
  async function load(spots) {
    const [ens, det] = await Promise.all([get("ensemble-api.open-meteo.com/v1/ensemble", spots, ENS), get("api.open-meteo.com/v1/forecast", spots, DET).catch(() => [])]);
    return combine(ens, det);
  }

  // Puts a blend into Open-Meteo's main forecast, so everything that reads it agrees: daily snow and gusts become the
  // middle values, coming hours are scaled to match, and the sky no longer promises snow that most runs don't have.
  function apply(f, days, nowKey) {
    f.blend = days;
    const D = f.daily, H = f.hourly, today = nowKey.slice(0, 10);
    D.time.forEach((date, i) => {
      const b = days[date];
      if (!b || date < today) return;
      const kOf = (main, mid) => (main > 0 ? Math.min(2.5, Math.max(0.3, mid / main)) : 1);
      const kSnow = b.snow.mid < 0.5 && b.snow.hi < 1 ? 0 : kOf(D.snowfall_sum[i], b.snow.mid), kGust = b.gust ? kOf(D.wind_gusts_10m_max[i], b.gust.mid) : 1;
      H.time.forEach((t, h) => {
        if (t.slice(0, 10) !== date || t < nowKey) return;
        H.snowfall[h] = (H.snowfall[h] ?? 0) * kSnow;
        for (const k of ["wind_speed_10m", "wind_gusts_10m"]) if (H[k]?.[h] != null) H[k][h] *= kGust;
      });
      D.snowfall_sum[i] = b.snow.mid;
      if (b.gust) D.wind_gusts_10m_max[i] = b.gust.mid;
      if (D.wind_speed_10m_max?.[i] != null) D.wind_speed_10m_max[i] *= kGust;
      const c = D.weather_code[i], p = b.snow.chance[1];
      if (date > today) {
        if (SNOWY(c)) D.weather_code[i] = p < 40 ? ((D.sunshine_duration?.[i] ?? 0) > 3 * 3600 ? 2 : 3) : b.snow.mid >= 15 ? 75 : b.snow.mid >= 5 ? 73 : 71;
        else if (c <= 3 && p >= 60) D.weather_code[i] = b.snow.mid >= 5 ? 73 : 71;
      }
    });
    return f;
  }
  // "2–35", "12" or "0"
  const range = (s) => { const a = Math.round(s.lo), b = Math.round(s.hi); return a === b ? String(b) : `${a}–${b}`; };
  globalThis.WXB = { load, combine, apply, range };
})();
