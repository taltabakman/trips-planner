// Recent SnowBrains (snowbrains.com) posts about Tignes, Val d'Isère and the Alps, read through the site's
// public WordPress search API. They add context the forecast numbers don't have: storm outlooks,
// avalanche incidents, season snow reports. Article text is third-party content, passed to the agent as data.

type Row = Record<string, any>;
export interface SnowPost { id: number; date: string; title: string; link: string; text: string }

const API = "https://snowbrains.com/wp-json/wp/v2/posts";
const LOCAL = /tignes|val d['’]is[eè]re|espace killy|tarentaise|savoie|french alps|northern alps|france/i;
const MAX_AGE_DAYS = 14;

function plain(html: string) {
  return html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ")
    .replace(/&#8217;|&rsquo;/g, "’").replace(/&#8211;|&ndash;/g, "–").replace(/&#8212;|&mdash;/g, "—")
    .replace(/&#8220;|&#8221;|&quot;/g, '"').replace(/&amp;/g, "&").replace(/&nbsp;|&#160;/g, " ").replace(/&#\d+;/g, "")
    .replace(/\s+/g, " ").trim();
}

// Keep the sentences that mention our area; fall back to the opening of the article.
function relevant(text: string, limit = 900) {
  const sentences = text.split(/(?<=[.!?])\s+/);
  const hits = sentences.filter((s) => LOCAL.test(s));
  const out = (hits.length ? hits : sentences.slice(0, 4)).join(" ");
  return out.length > limit ? out.slice(0, limit) + "…" : out;
}

export async function searchSnowBrains(query: string, now = new Date(), perPage = 6): Promise<SnowPost[]> {
  const after = new Date(+now - MAX_AGE_DAYS * 864e5).toISOString().slice(0, 19);
  const p = new URLSearchParams({ search: query, per_page: String(perPage), after, orderby: "date", _fields: "id,date,title,link,content" });
  const res = await fetch(`${API}?${p}`, { headers: { "User-Agent": "trip-planner-alerts" }, signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`snowbrains ${res.status}`);
  const data = (await res.json()) as Row[];
  return data.map((x) => ({
    id: x.id, date: String(x.date).slice(0, 10), title: plain(x.title?.rendered ?? ""), link: x.link,
    text: relevant(plain(x.content?.rendered ?? "")),
  }));
}

// What every run reads: posts that mention Tignes / Val d'Isère, plus the latest Alps snow forecasts.
export async function recentSnowBrains(now = new Date()): Promise<SnowPost[]> {
  const lists = await Promise.all(["tignes", "val d'isere", "alps forecast"].map((q) => searchSnowBrains(q, now, 5).catch((e) => { console.error("snowbrains", q, e); return []; })));
  const seen = new Map<number, SnowPost>();
  lists.flat().forEach((p) => seen.has(p.id) || seen.set(p.id, p));
  return [...seen.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 8);
}
