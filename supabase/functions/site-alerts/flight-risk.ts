// Chance that Israel–Iran fighting disrupts the group's flights (Israeli airline, out on the trip's first day,
// back on its last). It reads Polymarket's public prices; nothing here is a forecast by an airline.
//
// The model, kept simple so it can be explained on the card:
// - "Israel x Iran ceasefire continues through <date>?" markets give S(t), the chance there is still no fighting
//   on date t. Between market dates S is interpolated on a log scale; after the last one it continues at the
//   average daily rate of the last two weeks of markets.
// - In June 2025 Israel's airspace was shut for about 12 days and Israeli airlines flew only rescue flights.
//   So the outbound flight is at risk if fighting starts in the 12 days before it, and the return if fighting
//   starts during the trip. Israeli airlines cancel about 90% of flights while the airspace is shut.
// - Foreign airlines suspend Tel Aviv for weeks longer; the airspace and airline markets are shown as cross-checks.
type Row = Record<string, any>;

export const CLOSURE_DAYS = 12;
export const CANCEL_IF_CLOSED = 0.9;
const DAY = 864e5;
const GAMMA = "https://gamma-api.polymarket.com/public-search";

export const QUERIES = {
  ceasefire: { q: "Israel x Iran ceasefire continues through", re: /^Israel x Iran ceasefire continues through/i },
  airspace: { q: "Israeli airspace closed by", re: /^Israeli airspace closed by/i },
  airlines: { q: "Major airlines suspend Ben Gurion flights by", re: /^Major airlines suspend Ben Gurion flights by/i },
};

export interface Market { question: string; url: string; end: string; yes: number; volume: number }

async function search(q: string, re: RegExp): Promise<Market[]> {
  const p = new URLSearchParams({ q, limit_per_type: "10", events_status: "active" });
  const res = await fetch(`${GAMMA}?${p}`, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`polymarket ${res.status}`);
  const out: Market[] = [];
  for (const e of (await res.json()).events ?? []) {
    for (const m of e.markets ?? []) {
      if (m.closed || !re.test(m.question ?? "")) continue;
      const names = JSON.parse(m.outcomes ?? "[]"), prices = JSON.parse(m.outcomePrices ?? "[]");
      const i = names.indexOf("Yes"), yes = Number(prices[i]);
      if (i < 0 || !isFinite(yes) || !m.endDate) continue;
      out.push({ question: m.question, url: `https://polymarket.com/event/${e.slug}`, end: m.endDate, yes, volume: Math.round(Number(m.volume) || 0) });
    }
  }
  return out.filter((m, i, a) => a.findIndex((x) => x.question === m.question) === i).sort((a, b) => a.end.localeCompare(b.end));
}

export async function fetchMarkets() {
  const [ceasefire, airspace, airlines] = await Promise.all(Object.values(QUERIES).map((x) => search(x.q, x.re)));
  return { ceasefire, airspace, airlines };
}

// S(t): chance the ceasefire still holds at time t (ms), from the ceasefire markets.
export function survival(now: number, ceasefire: Market[]) {
  const pts: [number, number][] = [[now, 1]];
  for (const m of ceasefire) {
    const t = Date.parse(m.end);
    if (t <= now) continue;
    pts.push([t, Math.max(1e-4, Math.min(pts[pts.length - 1][1], m.yes))]); // never rises with time
  }
  const [tl, sl] = pts[pts.length - 1];
  const ref = pts.find(([t]) => t >= tl - 14 * DAY && t < tl) ?? pts[0];
  const tail = tl > ref[0] ? Math.log(ref[1] / sl) / (tl - ref[0]) : 0; // per-ms hazard after the last market
  return (t: number) => {
    if (t <= now) return 1;
    if (t >= tl) return sl * Math.exp(-tail * (t - tl));
    const k = pts.findIndex(([x]) => x >= t), [t0, s0] = pts[k - 1], [t1, s1] = pts[k];
    return s0 * Math.pow(s1 / s0, (t - t0) / (t1 - t0));
  };
}

export function estimate(now: number, startDate: string, endDate: string, mk: { ceasefire: Market[]; airspace: Market[]; airlines: Market[] }) {
  if (!mk.ceasefire.length) throw new Error("no open ceasefire markets");
  const S = survival(now, mk.ceasefire);
  const out = Date.parse(startDate + "T08:00:00+02:00"), back = Date.parse(endDate + "T20:00:00+01:00");
  const pct = (x: number) => Math.round(Math.max(0, x) * 1000) / 10;
  const war = 1 - S(back);
  const outbound = CANCEL_IF_CLOSED * (S(out - CLOSURE_DAYS * DAY) - S(out));
  const ret = CANCEL_IF_CLOSED * (S(out) - S(back));
  return {
    war_pct: pct(war), outbound_pct: pct(outbound), return_pct: pct(ret), total_pct: pct(outbound + ret),
    inputs: { ...mk, closure_days: CLOSURE_DAYS, cancel_if_closed: CANCEL_IF_CLOSED },
  };
}
