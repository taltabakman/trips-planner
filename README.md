# Trips planner: Gazezet Basecamp

The La Gazezet group's shared app for a ski week in Tignes, 2–9 Jan 2027.

- **Live:** https://trips-planner-weld.vercel.app (`trips-planner.vercel.app` is a stranger's project)
- **Repo:** `taltabakman/trips-planner`, local folder `~/tignes-planner`. A push to `main` deploys to production.
- **Backend:** Supabase project `chdtjqdqvbyxvnbxcisz`
- **Working on it:** [CLAUDE.md](CLAUDE.md) has the release steps, decisions and gotchas.
  [docs/stack-setup.md](docs/stack-setup.md) explains the GitHub + Vercel + Supabase setup, written to be reused.

It started as a restaurant planner, which has two parts:

- **Restaurants:** village restaurants within walking distance of the accommodation.
- **On the slopes:** mountain restaurants and bars across Tignes and Val d'Isère, on a piste map.

Both show ratings, rankings and booking links. A shared week plan holds a dinner for each night, and a
suggestion of where to ski and have lunch for each ski day (see Ski plan). Lunches are not planned or booked.
Each planned meal has a Google Maps link: walking directions from where you are for village restaurants, and a pin for slope
venues (Google Maps can't route on pistes).
Each planned meal also has a reservation time and a comment box (table, who booked, deposit…), shared with the group and
saved in `plan_nights.res_time` / `plan_nights.note`. Both are cleared when the meal's restaurant changes, like the booking ticks.

`docs/project-summary.html` is a one-page summary written on 3 Dec 2026. It is a snapshot: where it differs from this file, this file is right.

A **Packing** tab gives each person their own packing list. They can add or remove items and tick them off; the list is private and saved to their account.

## How it works

- **`site/`** is the whole app, and any static host can serve it. Vercel is the live host (`vercel.json`). `netlify.toml` is left from the first host, whose builds are stopped. The main files:
  - `index.html` is the page.
  - `blend.js` combines the weather models (see Weather).
  - `basemap.json` holds OpenStreetMap roads, buildings and lifts for the village map.
  - `basemap_slopes.json` holds the pistes and lifts for the slopes map.
  - `ski_routes.json` holds one route per ski plan area, for the map in a ski day. Rebuild it with
    `python3 build/slopes/build_routes.py` when the lifts in `supabase/functions/ski-plan/areas.ts` change.
  - `sw.js` is the service worker: offline shell and push notifications. Bump its `VERSION` on every front-end release.
- **Supabase** stores the data: restaurants, the trip, the members, the meal plan, favourites, packing, groceries, alerts, wine lists and chats.
  - People sign in with an email link or the code in the same email. Row-level security only lets in emails listed in `trip_members`.
  - Changes reach everyone on the trip live.
- The key in `index.html` is Supabase's public key, which is meant to be visible. The access rules are what protect the data.

## Run locally

```bash
python3 -m http.server 8130 --bind 127.0.0.1 --directory site
```

Open http://localhost:8130. The sign-in link only works if `http://localhost:8130/**` is listed under **Authentication → URL Configuration → Redirect URLs** in Supabase.

## Database

- `supabase/migrations/` holds the schema, the access rules and the live-update setup.
- `supabase/seed.sql` creates the trip.
- To add someone to the trip:

```sql
insert into public.trip_members (trip_id, email) select id, 'friend@example.com' from public.trips;
```

## Data build

`build/` contains the restaurant research and the scripts used to assemble it:
- `restaurants_final.json` is what was loaded into the `restaurants` table.
- Walking times use the straight-line distance × 1.3 at 4.2 km/h.
- Ratings and booking links are a snapshot from November 2026.
- `merge.py` is the one-off script that added categories and ratings. It ran against an earlier single-file version of the page.
- `slopes/` holds the mountain-venue research:
  - `research_*.json` is the raw research for each side.
  - `merge_slopes.py` combines it into `slopes_final.json`, which is what was loaded with `zone = 'slope'`.
  - `osm_pistes.json` is the OpenStreetMap piste data used to build `site/basemap_slopes.json` and, with `build_routes.py`, `site/ski_routes.json`.
- `make_test_harness.py` builds `site/_test.html` for local testing: the signed-in app on an in-memory fake database.
  Run `python3 build/make_test_harness.py`, start the local server and open http://localhost:8130/_test.html.
  - The fake database is `build/fake_supabase.js`. Edit it there: the script copies it to `site/_fake.js`, which git ignores.
  - Run the script again after each change to `index.html`, because `_test.html` is a copy.

## Trip assistant (AI chat)

The "Ask AI" button opens a chat with Claude Sonnet, called through OpenRouter. It can:
- search the restaurants and read the plan,
- set dinners,
- read the ski plan, change a ski day (place, alternative, lunch ideas), swap days, or put a day back to automatic,
- tick booked, pending or card given, and set a meal's reservation time and comment,
- manage favourites,
- read and edit the asking person's own packing list,
- answer weather questions, with the same ranges as the weather panel.

How it works:
- The model runs in the Supabase Edge Function `supabase/functions/trip-assistant`.
- The function acts with the signed-in member's own token, so the same access rules apply.
- The OpenRouter key is stored only as the function secret `OPENROUTER_API_KEY`. It never goes in the page or the repo.
- An optional `ASSISTANT_MODEL` secret overrides the default model, `anthropic/claude-sonnet-5.5`.
- Replies stream: the function passes the model's text to the page as it is written (one JSON object per line), with short status notes while tools run.
- Conversations are saved in `chat_sessions` and `chat_messages`. Each person sees only their own chats, can reopen any of them, and the last one opens automatically. The function sends the model the most recent 16 messages of the open chat.

## Packing list

- Each person's list is stored in `packing_items`, one row per item with its category, name, order and tick. Access rules let each person see and change only their own rows.
- The first time someone opens the tab, their list is filled from the group list in `index.html` (`PACK`). That list was copied from https://ynoncoen.github.io/ski/#packing.
- An item marked for one person (for example Ynon's Machinetta) goes only onto that person's list. It's matched by a hint in their email (`PACK_HINT`).
- **Edit list** lets you add items or a new category, remove items, and reset your list to the group list.
- The trip assistant can read and edit the packing list of the person it is talking to (`get_packing_list`, `set_packed`, `add_packing_item`, `remove_packing_item`). It runs with that person's token, so it cannot see anyone else's list.
- `packing_checks` is the earlier ticks-only table. It is unused and empty, and can be dropped.

## Groceries

A shared shopping list for the first-day supermarket run, with directions to the closest supermarket. Unlike packing,
everyone on the trip sees and edits the same list, including its order (drag, or arrow keys). It is stored in
`grocery_items`; the starting items come from the migration that created the table.

## Wine helper

The 🍷 button on a restaurant or a planned meal. Photograph the wine list (up to 4 pages) and get a table of the wines
with a score, value against a typical French shop price, and pairings with mountain dishes.

- The `wine-scan` Edge Function sends the photos to a vision model and saves the result in `wine_lists`, for the whole
  group. Photos are not kept. Limit: 20 scans a day per member.
- Scores and shop prices are the model's estimates, not looked up. When a list has no bottle price, the value is worked
  out from the glass or carafe price and marked ≈.
- `wine_marks` holds each member's thumbs up/down and what was ordered. It is keyed by wine name, so a wine liked in one
  restaurant shows as liked in another.
- Optional secret `WINE_MODEL` overrides the default, `anthropic/claude-sonnet-5.5` (about $0.06 a scan).

## Mountain alerts

The bell next to **Ask AI** opens a board of mountain alerts (snow storms, wind, cold, whiteout, travel days, slope lunches at risk).

- An Edge Function, `site-alerts`, is an agent. It reads the Open-Meteo forecast for the village (2,100 m), the Grande Motte glacier (3,000 m) and Val d'Isère, plus the trip plan. Snow and wind come as likely ranges and chances from several models (see Weather). Then the model posts, updates or clears alerts in `trip_alerts` through tools.
- `pg_cron` runs it every 6 hours at :05 (00:05, 06:05, 12:05, 18:05 UTC; job `site-alerts-6h`). The job signs its call with a random secret kept in the database vault. The function checks that secret through `check_alerts_cron_secret`, which only the service role can call.
- It also reads recent SnowBrains posts about the area (`snowbrains.ts`), as context the forecast numbers lack.
- When the rounded forecast, the plan and the active alerts haven't changed since the last model run, the run is logged without calling the model. Even with no change, the model is asked again at least every 12 hours. Every run is logged in `alert_runs`.
- Members can read alerts but not write them. **Check now** on the board runs the agent for the signed-in member, at most once every 10 minutes.
- Optional secret `ALERTS_MODEL` overrides the model (default `anthropic/claude-haiku-5.5`). It uses the same `OPENROUTER_API_KEY` as the assistant.

### Notification judge

Anything the agent posts goes on the board, but a phone notification has to pass a check first. Held alerts stay on
the board; they just don't buzz anyone's phone.

1. **Plain rules:** hold it if it is already over, ends before the day before arrival, comes after the trip, or the
   same key was sent at the same or higher severity in the last 48 hours.
2. **Model review:** a second model call (`ALERTS_JUDGE_MODEL`, default `anthropic/claude-sonnet-5.5`, temperature 0)
   gets the forecast, the plan, the candidates and what went to phones in the last 48 hours. It holds a candidate for
   `wrong_facts`, `wrong_severity`, `bad_timing` (more than 4 days ahead, 6 for travel days), `duplicate` (even when
   reworded) or `not_actionable`.
3. **If the judge fails,** warnings that end within 4 days (7 for travel) still go out. Everything else is held.

Each run records what was sent and what was held, with the reason, in `alert_runs.push_sent` / `push_held`.

### Test suite

`supabase/functions/site-alerts/evals.ts` holds 19 scenarios. Each one fixes the clock and builds a made-up forecast
(for example a 35 cm storm tomorrow, 100 km/h wind on a slope-lunch day, a storm a month before the trip, or the same
storm an hour after its notification). Ten scenarios run the whole agent and judge. Nine give the judge ready-made
candidates, some of them deliberately wrong (wrong day, inflated severity, reworded duplicate, an overstated flight-risk alert). Nothing is written to the
board or sent to phones.

Run it from the Supabase SQL editor after any change to the prompts or models:

```sql
select public.run_alert_evals();                                   -- all scenarios
select public.run_alert_evals(array['storm-tomorrow','judge-duplicate']);  -- some of them
-- a minute or two later:
select ran_at, passed, total, seconds, results from public.alert_evals order by id desc limit 1;
```

### Flight risk (Iran–Israel)

The top of the alerts board shows the chance that Israel–Iran fighting cancels the group's flights (Israeli airline,
out on the trip's first day, back on its last), with a 14-day trend line.

- Every `site-alerts` run, up to the return day, reads Polymarket's public prices (no key) in
  `supabase/functions/site-alerts/flight-risk.ts` and stores one row in `trip_flight_risk`. Members can read it.
- **Model:** the "Israel x Iran ceasefire continues through <date>?" markets give the chance there is still no
  fighting on each date. In June 2025 Israel's airspace was shut for about 12 days (`CLOSURE_DAYS`) and Israeli airlines
  cancelled nearly everything (`CANCEL_IF_CLOSED` = 0.9). So the outbound flight is at risk if fighting starts in the 12
  days before it, and the return if fighting starts during the trip. "Israeli airspace closed by…" and "Major airlines
  suspend Ben Gurion flights by…" are shown as cross-checks.
- **Notifications:** when the estimate rises 10 points or more since the last one the judge reviewed, a `flight-risk`
  alert (category `flights`) goes on the board and through the judge to phones. It becomes a warning at 35% or more.
  `trip_flight_risk.notified` records the judge's decision.
- These are betting prices, not airline forecasts. Foreign airlines stay away from Tel Aviv for weeks longer, so the
  numbers understate the risk for them.

## Weather

A weather chip in the header (a full-width strip on phones) shows the village's current temperature and fresh snow. It opens the weather panel.

- **Data:** the page fetches Open-Meteo directly from the browser (free, no key) and refreshes every 30 minutes. It covers three spots: the village at 2,100 m, the Grande Motte glacier at 3,000 m and Val d'Isère at 1,850 m.
- **Several models:** snow and gusts come from `site/blend.js`, which pools three ensembles (European, American, German; 122 runs) with six single models. It gives a likely range (3 times in 5 the real amount should fall inside), chances of 1, 10 and 20 cm, and how sure the forecast is.
  - The American and Canadian models are left out for gusts: they smooth the mountains away and show valley-level wind on the glacier.
  - Temperature, visibility and the hour-by-hour pattern still come from Open-Meteo's main forecast. Coming hours are scaled to match the blend.
  - The alerts and the trip assistant use the same file through the link `supabase/functions/_shared/blend.js`. Send its content as `_shared/blend.js` when deploying `site-alerts`, `trip-assistant` or `ski-plan`.
  - Ranges are cached for 2 hours. If they can't be read, the page, the alerts and the assistant use the single forecast.
- **Panel:**
  - The buttons at the top pick the place. Snow, the wind card and the one wind bar per day follow it; the lift advice always uses the glacier, where wind closes lifts first.
  - It shows current conditions, fresh snow in the last 24 h, snow depth, gusts and freezing level
  - Below that: the top active alert, a rule-based ski-day rating (no AI), a wind card for today or tomorrow, and the next 24 hours.
  - The "Fresh snow" chart always shows the village: the past 7 and next 16 days, with trip days in orange.
  - The 16-day list tags the trip days. From day 7 on it is marked as a trend.
- **Reading a day**, for example "3–15 cm · Snow 95%, 10+ cm 40% · Fairly sure":
  - `3–15 cm` is the likely amount.
  - `Snow 95%` is the chance of at least 1 cm.
  - `10+ cm 40%` is the chance of a bigger snowfall; it can also say `20+ cm`.
  - `Sure`, `Fairly sure` or `Unsure` is how far the models agree and how close the day is.
- **Before the trip:** trip days beyond the 16-day range show the typical weather for 2–9 Jan. It is averaged over recent winters from the Open-Meteo archive and cached for a week.
- **My week:** each day shows its forecast: snow for the village, wind for the glacier. Below it is a link to the day's ski plan.

## Ski plan

Each ski day (3–8 Jan) gets a suggested area, an alternative, the reasons, a route with a map and up to three lunch places nearby. It has
its own tab, **Ski plan**; tap a day for the detail. **My week** shows only the area's name, as a link to the same detail.

- The `ski-plan` Edge Function runs every 6 hours at :15 (`pg_cron` job `ski-plan-6h`, same vault secret as the alerts): about 1:15, 7:15, 13:15 and 19:15 in Tignes. It reads the forecast through `_shared/blend.js`.
- **Rules first, free:** `areas.ts` describes sixteen options (thirteen to ski, three without skiing) and scores each from wind, visibility, sun, new snow, cold and rain. The best six at most go on, plus the days without skiing in bad weather.
- **Variety is a rule, not a wish:** `spread()` finds the week with the best total score when going back to a place costs points. The model starts from that week. An answer that repeats a place more than needed is refused (`repeats()`). Lunch places rotate too.
- **Full days:** the group skis 20–30 km a day or more, so the routes from the door are 20–26 km of runs, with laps on different runs. Bus trips and the Val Claret lifts are shorter; they are for bad weather. `km` in `areas.ts` must match what `build_routes.py` prints.
- **Several days in Val d'Isère:** the first three picks there get a bonus on days with good weather (`VAL_DAYS`). A first answer from the model with fewer than the rules suggest is refused and asked for again.
- **Ski-in ski-out first:** a bus trip is the pick only when no area that can be reached on skis makes sense; otherwise it is at most the alternative. The same goes for days without skiing (`mayPick()`). In bad weather this can mean going back to the same trees. The ski routes from Val Claret were traced in the OpenStreetMap data.
- **Options by road:** the trees above Les Brévières use the Tignes bus. The La Daille and Le Fornet woods use the free Tignes 1800 – Val d'Isère bus. Its times are written in `areas.ts`, from [valdisere.com](https://www.valdisere.com/en/village-guide/getting-around/free-shuttles) for winter 2026–27.
- **Then one model call for the whole week:** Claude Haiku 5.5 with high reasoning picks the area and the alternative and writes the reasons. It can only choose from the list. Routes and lunch places come from `areas.ts` and the `restaurants` table, not from the model.
- **Cost:** about half a cent per call. The model isn't asked when the forecast hasn't really changed (a rounded fingerprint is compared).
- **If the model fails** or its answer is unusable, it is asked once more; after that the rules' own choices are saved for the days that are missing.
- **Changed by the group:** Ask AI can change a day on request. The day is marked `by: "group"`, keeps the automatic version in `auto`, and is never overwritten; only its weather is refreshed. The other days avoid the same place at the next rewrite. Resetting puts the automatic version back.
- **When it is rewritten:** only if a coming day's forecast has really changed. Otherwise the plan stays as it is and the model isn't called. A day that is over, or that the group changed, doesn't cause a rewrite.
- **Route map:** a day's detail draws the lifts, numbered in order, and the runs between them, with the lunch places. The alternative has its own map. Days without skiing have none.
  - The lines come from `site/ski_routes.json`. `build/slopes/build_routes.py` finds the easiest way down between the lifts in the OpenStreetMap piste data: green or blue before red, never black.
  - It is a suggested way and doesn't know which lifts or runs are open.
  - Kilometres count the runs only, not the lifts, and are measured flat on the map.
- Past days are never rewritten, nor is today after 10:00 Paris time.
- The tag says how much to trust it: `Firm` (today or tomorrow), `Likely` (up to 5 days ahead) or `Early idea` (further ahead, or the weather models disagree).
- It knows the forecast, not lift status or avalanche risk. The wind limits per area are rules of thumb.
- `ski_plan` holds one row per day and `ski_plan_runs` the log with cost and errors. Members can read both and change a day that exists (row security and column grants); only the function creates rows.
- To try made-up weather, call it with the cron secret and `{"mode":"test","days":[{"date":"2027-01-10","gust_mid":95,"gust_hi":115}]}`. Missing values mean a calm, sunny day. Nothing is saved.

## Push notifications

Each phone opts in from the 🔔 panel ("Notify me on this phone"), with its own switches for warnings,
heads-ups, meeting points and quiet hours (22:00–07:00 Paris; warnings still come through).
On iPhone this works only in the installed app (iOS 16.4+).

- `push_subscriptions` holds one row per phone; RLS and column grants let people manage only their own rows.
- The `push` Edge Function sends standard Web Push (VAPID + aes128gcm, WebCrypto only, no libraries).
  Its signing key pair is generated on first use and stored in the database vault
  (`push_vapid_get` / `push_vapid_init`, service role only), so nobody has to create or paste a key.
- `site-alerts` forwards an alert to `push` only when it is a new heads-up/warning or its severity went up.
- `site/sw.js` shows the notification and, when tapped, opens the app on the alerts or Meet panel.

## Meet up

The 📍 button opens a panel with a map of meeting points and of friends who are sharing their location.

- `meet_points` (+ `meet_replies` for "On my way / Running late / Can't make it"). Setting a point
  notifies everyone else through the `push` function (once per point, within 15 minutes of creating it).
- `member_locations` keeps only each person's latest position, readable by the group only while
  `share_until` is in the future. Sharing is opt-in for 30 min, 2 h or until 17:00 and updates only while
  the app is open (browsers don't allow background location for web apps). A pg_cron job
  (`member-locations-cleanup`, every 10 min) deletes expired rows.

## Edge Functions and secrets

| Function | verify_jwt | What it does |
|---|---|---|
| `trip-assistant` | true | The AI chat |
| `wine-scan` | true | Reads a photographed wine list |
| `site-alerts` | false | Alerts and flight-risk agent. Checks its own cron secret or a member's token |
| `ski-plan` | false | The daily ski plan. Only the cron job may call it; it checks the cron secret |
| `push` | false | Sends Web Push. Does its own checks |
| `trace-check` | false | Reports whether Langfuse tracing works |

`verify_jwt` must stay as listed when a function is redeployed. `_shared/trace.ts` is used by all of them except
`push`, and `_shared/blend.js` by `trip-assistant`, `site-alerts` and `ski-plan`. Send them with each function that uses them.
`trip-assistant` also uses `ski-plan/areas.ts`, so redeploy both functions when that file changes.

Secrets live in Supabase → Edge Functions → Secrets. Nothing is set in Vercel.

| Secret | Needed | What it sets |
|---|---|---|
| `OPENROUTER_API_KEY` | yes | Every AI call |
| `ASSISTANT_MODEL` | no | Default `anthropic/claude-sonnet-5.5` |
| `ALERTS_MODEL` | no | Default `anthropic/claude-haiku-5.5` |
| `ALERTS_JUDGE_MODEL` | no | Default `anthropic/claude-sonnet-5.5` |
| `WINE_MODEL` | no | Default `anthropic/claude-sonnet-5.5` |
| `SKI_PLAN_MODEL` | no | Default `anthropic/claude-haiku-5.5` |
| `LANGFUSE_SECRET_KEY`, `LANGFUSE_PROJECT_ID` | for tracing | Both must be set, or tracing is off |
| `LANGFUSE_HOST` | no | Default `https://cloud.langfuse.com` (EU) |

Supabase provides `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` itself. The cron secret and the push
keys are created inside the database vault, so there is nothing to copy.

## Tracing with Langfuse

Each AI request or alerts run is one trace, with its model calls, cost and tool calls inside. Traces carry the Supabase
user id, never the email, and are tagged `trip-planner`. Market Pulse and FinSight use the same scheme. To check it, open
https://chdtjqdqvbyxvnbxcisz.supabase.co/functions/v1/trace-check: `"ok": true` means Langfuse accepted a test trace.
