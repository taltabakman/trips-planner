# Trips planner stack: GitHub + Vercel + Supabase (reusable setup)

How the Gazezet Basecamp app (`~/tignes-planner`) is set up, written so the same setup can be copied
to other projects. It contains no secret values; it only says where each secret lives.
Written 7 Dec 2026, updated 27 Dec 2026. Market Pulse was built from it.

## 1. The shape of the app

```
Phone / browser ──► Vercel (static files from site/) ──► the page talks directly to Supabase:
                                                          • Auth (email magic link)
                                                          • Postgres via the REST API, protected by RLS
                                                          • Realtime (live updates between members)
                                                          • Edge Functions (AI assistant, alerts, push)
                                                          • pg_cron (scheduled jobs) + Vault (job secrets)
```

- **No backend server and no build step.** The whole front end is plain files (`site/index.html`,
  `sw.js`, `manifest.webmanifest`, JSON map data). Vercel only serves them.
- **Supabase is the backend.** The page uses the public (publishable) key; row-level security decides
  what each signed-in user can read and write. Anything that needs a private key (OpenRouter, VAPID
  push keys) runs in an Edge Function.

## 2. Repository (GitHub)

- Repo: `taltabakman/trips-planner`, branch `main` only. Local clone: `~/tignes-planner`.
- Remote: `git@github-personal:taltabakman/trips-planner.git`. `github-personal` is an alias in
  `~/.ssh/config` (HostName github.com, User git, a personal SSH key), so personal repos use the
  personal GitHub account instead of the work one. Reuse it for any personal repo:
  ```bash
  git remote add origin git@github-personal:taltabakman/<repo>.git
  ```
- Layout:

  | Path | What it is |
  |---|---|
  | `site/` | Everything Vercel serves. `_test*` / `_fake*` files are git-ignored local test harness files. |
  | `supabase/migrations/` | One `.sql` file per schema change, named `YYYYMMDDHHMMSS_name.sql`. |
  | `supabase/seed.sql` | Creates the trip row and its first members. |
  | `supabase/functions/<name>/index.ts` | Edge Functions (Deno + TypeScript). |
  | `build/` | One-off data scripts and research JSON (not deployed). |
  | `vercel.json`, `netlify.toml` | Static hosting config (Netlify was the first host; Vercel is the live one). |
  | `docs/project-summary.html` | One-page summary of the project. |

- `.gitignore` blocks `.env` / `.env.*`. **No key is ever committed**, except the Supabase publishable
  key in `index.html`, which is meant to be public.

## 3. Vercel (hosting)

- Live URL: https://trips-planner-weld.vercel.app. (`trips-planner.vercel.app` belongs to someone else.)
- The project is linked to the GitHub repo through Vercel's GitHub integration, set up in the Vercel
  dashboard (there is no `.vercel/` folder in the repo). **Every push to `main` deploys to production**
  within about a minute. Other branches get preview URLs (`trips-planner-<hash>.vercel.app`).
- `vercel.json`:
  ```json
  {
    "buildCommand": "",
    "outputDirectory": "site",
    "headers": [
      { "source": "/(.*)", "headers": [
        { "key": "X-Frame-Options", "value": "DENY" },
        { "key": "Referrer-Policy", "value": "strict-origin-when-cross-origin" },
        { "key": "X-Content-Type-Options", "value": "nosniff" } ] },
      { "source": "/sw.js", "headers": [
        { "key": "Cache-Control", "value": "no-cache" },
        { "key": "Service-Worker-Allowed", "value": "/" } ] },
      { "source": "/manifest.webmanifest", "headers": [
        { "key": "Content-Type", "value": "application/manifest+json" } ] }
    ]
  }
  ```
  - Empty `buildCommand` + `outputDirectory: "site"` means "serve this folder as is".
  - `sw.js` must be `no-cache`, otherwise phones keep an old service worker for hours.
- **PWA updates:** the service worker caches the app shell under a version name
  (`const VERSION = "gazezet-v…"` in `sw.js`). Bump it on every front-end release, or installed apps
  keep showing the old page. Users may still need to fully close and reopen the installed app.
- No environment variables are set in Vercel: the static page needs none.

## 4. Supabase (backend)

Project ref `chdtjqdqvbyxvnbxcisz` → URL `https://chdtjqdqvbyxvnbxcisz.supabase.co`. Free plan is enough.

### 4.1 Client in the page
```html
<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js"></script>
```
```js
const SB_URL = "https://<ref>.supabase.co";
const SB_KEY = "sb_publishable_…"; // public key; row-level security protects the data
sb = supabase.createClient(SB_URL, SB_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
```

### 4.2 Auth: email magic link, members only
- `sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname } })`.
- Dashboard → **Authentication → URL Configuration**:
  - Site URL = the Vercel URL.
  - Redirect URLs: the Vercel URL with `/**`, `https://trips-planner-*.vercel.app/**` for previews, and
    `http://localhost:8130/**` for local runs. A missing entry makes the email link land on the wrong
    site.
- Anyone can request a link, but only emails listed in `trip_members` can see data (next section).

### 4.3 Access rules (the pattern to copy)
- Membership table `trip_members (trip_id, email, role)`.
- A helper function in a `private` schema (not exposed by the API):
  ```sql
  create function private.is_trip_member(t uuid) returns boolean
  language sql stable security definer set search_path = '' as $$
    select exists (select 1 from public.trip_members m
                   where m.trip_id = t and m.email = lower(coalesce(auth.jwt() ->> 'email', '')));
  $$;
  ```
- Every table: `enable row level security`, `revoke all … from anon, authenticated`, then grant only
  what is needed and add policies such as
  `using ((select private.is_trip_member(trip_id)))`.
- Per-person data (packing list, chat history, push subscriptions) uses `user_id = auth.uid()` instead.
- Tables that only server code writes (alerts, flight risk): members get `select` only; the Edge
  Function writes with the service role.
- After schema changes, run the Supabase **security advisors**: they catch missing RLS and missing
  `search_path`.

### 4.4 Realtime
Tables that should update live are added to the `supabase_realtime` publication. Here: `plan_nights`, `favourites`, `trips`,
`trip_alerts`, `meet_points`, `meet_replies`, `member_locations`, `grocery_items`, `wine_lists`, `wine_marks`. The page subscribes
with `sb.channel(...).on("postgres_changes", { schema: "public", table: "plan_nights" }, refresh)`.
RLS also applies to realtime, so people only receive rows they may read.

### 4.5 Edge Functions
| Function | verify_jwt | What it does |
|---|---|---|
| `trip-assistant` | true | AI chat; acts with the caller's own token, so RLS applies |
| `wine-scan` | true | Reads a photographed wine list with a vision model |
| `trace-check` | false | Says whether Langfuse tracing works; shows no secret values |
| `site-alerts` | false | Weather and flight-risk agent, every 6 hours; checks its own cron secret or a user token |
| `push` | false | Sends Web Push (VAPID keys are generated on first use and stored in Vault); does its own auth checks |

- The page calls them with `fetch(SB_URL + "/functions/v1/<name>", { headers: { apikey: SB_KEY, Authorization: "Bearer " + accessToken } })`.
- **CORS:** each function has an allow-list of origins: localhost, the old Netlify URL and a regex
  for Vercel, `^https://trips-planner[a-z0-9-]*\.vercel\.app$`. Add the new project's domain here.
- **Secrets** are set in Dashboard → Edge Functions → Secrets (the user sets them; never put them in the
  repo or the page):
  - `OPENROUTER_API_KEY`: the AI calls go through OpenRouter.
  - Optional model overrides: `ASSISTANT_MODEL`, `ALERTS_MODEL`, `ALERTS_JUDGE_MODEL` and `WINE_MODEL`. The defaults
    are in the README.
  - `LANGFUSE_SECRET_KEY` and `LANGFUSE_PROJECT_ID`: optional tracing.
  - `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are provided automatically.

### 4.6 Scheduled jobs: pg_cron + Vault
- Enable the `pg_cron` and `pg_net` extensions.
- A random secret is created once in Vault:
  `select vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'), 'site_alerts_cron_secret', …)`.
- `cron.schedule('site-alerts-6h', '5 */6 * * *', $$ select net.http_post(url := …/functions/v1/site-alerts, headers := jsonb_build_object('x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'site_alerts_cron_secret')), …) $$)`.
- The function checks the header through `check_alerts_cron_secret(s)`, a security-definer function
  only the service role may call. With this pattern, a function can run on a schedule with
  `verify_jwt = false` and still not be open to the public.
- A second job (`member-locations-cleanup`, every 10 minutes) deletes expired rows.

## 5. How changes are made (the workflow Claude used)

- **Supabase MCP server per project** in `~/.claude.json` (local to one computer; add it again on a new one):
  ```json
  "supabase-tignes": { "type": "http", "url": "https://mcp.supabase.com/mcp?project_ref=chdtjqdqvbyxvnbxcisz" }
  ```
  - It signs in to your Supabase account through OAuth the first time it is used.
  - For a project Claude should only read, add `&read_only=true`, as the other `supabase` entry does.
  - One entry per project, scoped by `project_ref`, so Claude can't touch the wrong project.
- **Schema change:** write `supabase/migrations/<timestamp>_<name>.sql`, then apply the same SQL with
  the MCP `apply_migration` tool, so the repo and the live database stay in step.
- **Function change:** edit `supabase/functions/<name>/*.ts`, then deploy with the MCP
  `deploy_edge_function`, sending the full text of every file of that function. No Supabase CLI or
  Deno is installed on this Mac. Syntax checks run locally with Node:
  `node -e 'require("module").stripTypeScriptTypes(...)'` followed by `node --check`.
- **Front-end change:** edit `site/`, bump `VERSION` in `sw.js`, test locally, commit and push to
  `main`. Vercel deploys it.
- **Local run:**
  ```bash
  python3 -m http.server 8130 --bind 127.0.0.1 --directory site
  ```
  Claude starts it from the `tignes-planner` entry in `~/.claude/launch.json`. `build/make_test_harness.py`
  makes `site/_test.html`, which runs the app on an in-memory fake database with no sign-in.
- Order on a release: database migration first, then functions, then push the front end. Each step
  is backwards compatible with the one before.

## 6. Checklist for a new project

1. **GitHub:** create a private repo under `taltabakman` and clone it via `git@github-personal:…`. Add a
   `.gitignore` with `.env*`.
2. **Layout:** a `site/` folder for the static app, plus `supabase/migrations/` and
   `supabase/functions/`.
3. **Supabase:** create the project (pick a region near the users).
   - Copy the project ref and the publishable key.
   - Add an MCP entry `supabase-<project>` with that `project_ref`.
4. **Auth:** turn on email magic link. Set the Site URL and the Redirect URLs for production, previews
   and localhost.
5. **First migration:** the membership table, `private.is_<thing>_member()`, RLS and policies on every
   table, and the realtime publication for live tables. Then run the advisors.
6. **Vercel:** Add New Project → import the GitHub repo.
   - Framework "Other", no build command, output directory `site`. Or commit the `vercel.json` above.
   - Rename the project if the default `*.vercel.app` name is taken.
7. **Back in Supabase:** add the final Vercel domain to the Auth redirect URLs and to the Edge
   Functions' CORS allow-list.
8. **Secrets:** set them yourself in Supabase → Edge Functions → Secrets.
9. **Scheduled jobs (if needed):** enable `pg_cron` and `pg_net`, create a Vault secret, schedule the
   job and check the secret in the function.
10. **PWA (optional):** add `manifest.webmanifest`, icons and a versioned `sw.js`, with the `no-cache`
    header on `sw.js`.

## 7. Gotchas met on this project

- A service worker that isn't bumped means users see the old app. Bump `VERSION` and serve `sw.js`
  with `no-cache`.
- A missing redirect URL makes the magic link open the wrong host or fail.
- In a multi-row insert, supabase-js sends a missing column as `null`, not as its default. List every
  column in each row.
- Edge Function deploys through MCP replace the whole function. Always send every file.
- AI features stop with HTTP 402 when the OpenRouter credits run out. The app shows an error; nothing
  else breaks.
- An OpenRouter key can have its own spending limit. When that is used up, AI calls fail as if there were no credits,
  even with money on the account. Raise the limit on the key itself.
- Vercel Hobby blocks a deploy whose commit author isn't the personal GitHub account. Set the repo's local
  `git config user.email` to the personal address before the first commit.
- Values pasted into secrets can carry quotes or spaces. The code strips them for the Langfuse values.
- PWA manifest and icon tags must be in `<head>`; Chrome ignores them in the body and says the app can't be installed.
- Supabase's built-in email only reaches the project's own team. Other people need a custom SMTP sender.
- Free-plan Supabase projects can be paused after about a week with no activity. Check the dashboard if
  a project goes quiet between trips.
