// Web Push for the trip: lock-screen notifications for mountain alerts and meeting points.
// Phones subscribe from the page (rows in push_subscriptions). This function signs and encrypts
// each message itself (VAPID, RFC 8292; aes128gcm, RFC 8291) using only WebCrypto.
// The VAPID key pair is created on first use and kept in the database vault, so nobody handles it.
//
// Actions (POST JSON):
//   {action:"key"}               member  -> {publicKey}
//   {action:"test"}              member  -> sends a test notification to the caller's own devices
//   {action:"meet", meet_id}     member  -> tells the rest of the group about a meeting point the caller just set
//   {action:"alert", trip_id, alerts:[{key,severity,title,body}]}   service role only (from site-alerts)
import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2.45.4";

const ALLOWED_ORIGINS = ["http://localhost:8130", "http://127.0.0.1:8130"];
const VERCEL_ORIGIN = /^https:\/\/trips-planner[a-z0-9-]*\.vercel\.app$/;
const SITE = "https://trips-planner-weld.vercel.app";
const TZ = "Europe/Paris";

function cors(req: Request) {
  const o = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(o) || VERCEL_ORIGIN.test(o) ? o : SITE,
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}
const json = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });

type Row = Record<string, any>;

// ---------- encoding ----------
const enc = new TextEncoder();
function b64u(buf: ArrayBuffer | Uint8Array): string {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = ""; for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function unb64u(s: string): Uint8Array {
  const p = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  return Uint8Array.from(atob(p), (c) => c.charCodeAt(0));
}
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0; for (const p of parts) { out.set(p, i); i += p.length; }
  return out;
};

// ---------- VAPID keys ----------
interface Vapid { publicKey: string; signKey: CryptoKey }
let vapidCache: Vapid | null = null;
async function getVapid(db: SupabaseClient): Promise<Vapid> {
  if (vapidCache) return vapidCache;
  let { data } = await db.rpc("push_vapid_get");
  let row = Array.isArray(data) ? data[0] : data;
  if (!row?.private_jwk) {
    const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as CryptoKeyPair;
    const pub = b64u(await crypto.subtle.exportKey("raw", kp.publicKey));
    const jwk = JSON.stringify(await crypto.subtle.exportKey("jwk", kp.privateKey));
    const init = await db.rpc("push_vapid_init", { p_public: pub, p_private_jwk: jwk });
    if (init.error) throw new Error("Couldn't store push keys: " + init.error.message);
    ({ data } = await db.rpc("push_vapid_get")); // another request may have won the race
    row = Array.isArray(data) ? data[0] : data;
  }
  const jwk = JSON.parse(row.private_jwk);
  const signKey = await crypto.subtle.importKey("jwk", { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, d: jwk.d }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  vapidCache = { publicKey: row.public_key, signKey };
  return vapidCache;
}
async function vapidHeader(endpoint: string, v: Vapid): Promise<string> {
  const head = b64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const body = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: SITE })));
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, v.signKey, enc.encode(`${head}.${body}`));
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${v.publicKey}`;
}

// ---------- RFC 8291 message encryption (aes128gcm, single record) ----------
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}
async function encrypt(payload: string, p256dh: string, authSecret: string): Promise<Uint8Array> {
  const uaPublic = unb64u(p256dh), auth = unb64u(authSecret);
  const eph = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]) as CryptoKeyPair;
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", eph.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, eph.privateKey, 256));
  const ikm = await hkdf(auth, shared, concat(enc.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const plain = concat(enc.encode(payload), new Uint8Array([2])); // 0x02 = last (and only) record
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, plain));
  const rs = new Uint8Array([0, 0, 0x10, 0]); // record size 4096
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher);
}

// ---------- sending ----------
interface Msg { title: string; body: string; tag: string; url: string; urgency?: "high" | "normal" | "low"; ttl?: number }
async function sendTo(db: SupabaseClient, subs: Row[], msg: Msg) {
  const v = await getVapid(db);
  const payload = JSON.stringify({ title: msg.title, body: msg.body, tag: msg.tag, url: msg.url });
  let sent = 0, failed = 0, removed = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      const res = await fetch(s.endpoint, {
        method: "POST",
        headers: {
          Authorization: await vapidHeader(s.endpoint, v),
          "Content-Encoding": "aes128gcm",
          "Content-Type": "application/octet-stream",
          TTL: String(msg.ttl ?? 6 * 3600),
          Urgency: msg.urgency ?? "normal",
        },
        body: await encrypt(payload, s.p256dh, s.auth),
      });
      if (res.status === 404 || res.status === 410) { // the phone unsubscribed or the app was removed
        await db.from("push_subscriptions").delete().eq("id", s.id); removed++; return;
      }
      if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`);
      sent++;
      await db.from("push_subscriptions").update({ last_ok_at: new Date().toISOString(), fail_count: 0 }).eq("id", s.id);
    } catch (e) {
      failed++; console.error("push failed", s.id, String(e));
      await db.from("push_subscriptions").update({ fail_count: (s.fail_count ?? 0) + 1 }).eq("id", s.id);
    }
  }));
  return { sent, failed, removed };
}
const parisHour = () => +new Date().toLocaleString("en-GB", { timeZone: TZ, hour: "2-digit", hour12: false });
const quietNow = () => { const h = parisHour(); return h >= 22 || h < 7; };
const wants = (s: Row, pref: string, urgent = false) => s.prefs?.[pref] !== false && (urgent || !(s.prefs?.quiet !== false && quietNow()));
const firstName = (email: string) => {
  const w = (email.split("@")[0] || "").split(/[._\-+0-9]+/).filter(Boolean)[0] || "Someone";
  return w[0].toUpperCase() + w.slice(1);
};
const SUBS = "id,user_id,endpoint,p256dh,auth,prefs,fail_count";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "Use POST" }, 405);
  const url = Deno.env.get("SUPABASE_URL")!, serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const db = createClient(url, serviceKey, { auth: { persistSession: false } });
  let body: Row = {};
  try { body = await req.json(); } catch { /* empty body */ }
  const auth = req.headers.get("Authorization") ?? "";

  try {
    // Internal: the alerts agent forwards new or upgraded alerts.
    if (body.action === "alert") {
      if (auth !== `Bearer ${serviceKey}`) return json(req, { error: "Not allowed" }, 401);
      const subs = (await db.from("push_subscriptions").select(SUBS).eq("trip_id", body.trip_id)).data ?? [];
      const out: Row[] = [];
      for (const a of (body.alerts ?? []).slice(0, 6)) {
        const warn = a.severity === "warning";
        const to = subs.filter((s) => wants(s, warn ? "warn" : "heads", warn));
        if (!to.length) continue;
        out.push(await sendTo(db, to, {
          title: (warn ? "⚠️ " : "🏔️ ") + String(a.title).slice(0, 90), body: String(a.body).slice(0, 220),
          tag: "alert-" + a.key, url: "./?open=alerts", urgency: warn ? "high" : "normal", ttl: 12 * 3600,
        }));
      }
      return json(req, { ok: true, results: out });
    }

    // Everything else is a signed-in trip member.
    const userDb = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
    const { data: u } = await userDb.auth.getUser(auth.replace(/^Bearer\s+/i, ""));
    if (!u?.user) return json(req, { error: "Please sign in again." }, 401);
    const t = await userDb.from("trips").select("id").order("start_date").limit(1); // RLS: members only
    if (t.error || !t.data?.length) return json(req, { error: "You aren't on this trip's list." }, 403);
    const tripId = t.data[0].id as string;

    if (body.action === "key") return json(req, { publicKey: (await getVapid(db)).publicKey });

    if (body.action === "test") {
      const subs = (await db.from("push_subscriptions").select(SUBS).eq("trip_id", tripId).eq("user_id", u.user.id)).data ?? [];
      if (!subs.length) return json(req, { error: "This phone isn't set up for notifications yet." }, 400);
      const r = await sendTo(db, subs, { title: "🔔 Gazezet notifications are on", body: "You'll get mountain warnings and meeting points here.", tag: "test", url: "./?open=alerts", ttl: 600 });
      return json(req, { ok: true, ...r });
    }

    if (body.action === "meet") {
      const m = (await db.from("meet_points").select("id,trip_id,created_by,created_email,title,note,meet_at,cancelled,notified_at,created_at").eq("id", body.meet_id).maybeSingle()).data;
      if (!m || m.trip_id !== tripId || m.created_by !== u.user.id) return json(req, { error: "Meeting point not found." }, 404);
      if (m.cancelled || m.notified_at || Date.now() - Date.parse(m.created_at) > 15 * 6e4) return json(req, { ok: true, skipped: true });
      const claim = await db.from("meet_points").update({ notified_at: new Date().toISOString() }).eq("id", m.id).is("notified_at", null).select("id");
      if (!claim.data?.length) return json(req, { ok: true, skipped: true });
      const subs = ((await db.from("push_subscriptions").select(SUBS).eq("trip_id", tripId).neq("user_id", u.user.id)).data ?? [])
        .filter((s) => wants(s, "meet", true));
      const at = new Date(m.meet_at).toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
      const r = await sendTo(db, subs, {
        title: `📍 Meet at ${at} · ${m.title}`.slice(0, 100),
        body: `${firstName(m.created_email)} set a meeting point${m.note ? ": " + m.note : ""}. Tap to say if you're coming.`.slice(0, 220),
        tag: "meet-" + m.id, url: "./?open=meet", urgency: "high", ttl: Math.max(600, Math.round((Date.parse(m.meet_at) - Date.now()) / 1000) + 1800),
      });
      return json(req, { ok: true, ...r });
    }

    return json(req, { error: "Unknown action" }, 400);
  } catch (e) {
    console.error("push", e);
    return json(req, { error: "Something went wrong sending notifications." }, 500);
  }
});
