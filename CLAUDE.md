# Gazezet Basecamp (Tignes ski planner): working notes

[README.md](README.md) says what the app does and how each part works; read it first. This file holds what the code
doesn't tell you: how to release, what was decided and why, and what has gone wrong before.

## Facts

| | |
|---|---|
| Live | https://trips-planner-weld.vercel.app. Never check `trips-planner.vercel.app`: it is someone else's |
| Git | `git@github-personal:taltabakman/trips-planner.git`, `main` only, push = production deploy |
| Commit author | The personal email, set in this repo's local git config. Vercel can block commits by the work email |
| Supabase | `chdtjqdqvbyxvnbxcisz`, named `resturants-planner` in the dashboard |
| Front end | One file, `site/index.html`, plain JavaScript, no build step |
| Edge Functions | TypeScript on Deno. There is no Python in the running app; `build/` scripts are one-offs |

## Releasing

Order: database migration, then functions, then push the front end. Each step must work with the previous version of the
next one.

1. **Schema:** add `supabase/migrations/<YYYYMMDDHHMMSS>_<name>.sql` and apply the same SQL with the Supabase MCP tool
   `apply_migration`. Version numbers in the live history differ from the file names; the content matches.
   Don't run `supabase db push` without reconciling them first: it would try to apply everything again.
2. **Functions:** deploy with `deploy_edge_function`. It replaces the whole function, so send every file, including
   `_shared/trace.ts`, and keep `verify_jwt` as listed in the README.
   Shorter way, used for `ski-plan` and `trip-assistant` since 29 Dec: push first, then deploy an `index.ts` that only imports the real file from
   `https://raw.githubusercontent.com/taltabakman/trips-planner/<full commit sha>/supabase/functions/<name>/index.ts`, plus a `deno.json`
   whose `imports` maps `.../<sha>/supabase/functions/_shared/blend.js` to `.../<sha>/site/blend.js` (GitHub serves the link as text). A later
   push changes nothing until the function is deployed again with the new sha. The page must then work with the old function too.
3. **Front end:** bump `VERSION` in `site/sw.js`, or installed phones keep the old page. Commit and push.
4. **Check:** the live `/sw.js` shows the new `VERSION`. Phones may need the app closed and reopened.

After changing `_shared/trace.ts`, run `node tests/trace.test.mjs`. It needs no keys and sends nothing.

Test first on `_test.html` (README, "Data build") at phone and desktop width. After changing an alerts prompt or model, run
the alert evals (README, "Test suite"). The last full runs, on 12 Dec 2026, passed 15/15.

## Decisions

- **Packing is private to each person; groceries are shared by everyone.** Confirmed by Tal.
- **Only dinners are planned and booked** (none on Sat 9 Jan, departure day). Lunches were dropped on 29 Dec: the ski plan suggests
  places instead. `plan_nights` can still hold old lunch rows; the page ignores them and must not delete them.
- **Ski plan on Haiku 5.5 with high reasoning**, chosen by Tal for cost. Free rules narrow the choice first. Tal found the first version repetitive, so a
  different place every day is enforced in code where the weather allows it.
- **Ski-in ski-out first** (Tal, 29 Dec): bus trips are backups in the ski plan, or the pick only when nothing on skis makes sense. This beats variety.
- **Full ski days, and several in Val d'Isère** (Tal, 29 Dec): they usually ski 20–30 km a day, sometimes more. Never choose a place for being short, close or easy on a good day.
- **Ask AI may change ski days.** A changed day stays until someone resets it, also when the forecast changes.
- **Alerts run every 6 hours on Haiku; the judge stays on Sonnet.** They ran hourly on Sonnet until 12 Dec, which was the
  main OpenRouter cost across all three apps. Haiku scored the same on the evals.
- **Wine helper on Sonnet**, about half the cost of Opus.
- **Branding:** "Gazezet Basecamp" for the La Gazezet club. The assistant still calls itself the trip assistant, on purpose.
- **Wind** is shown as labelled, coloured bars with a key. Coloured numbers alone were confusing. The lift advice is a rule
  of thumb from gusts, not real lift status.
- **No expenses feature.** It was offered and declined.
- **Vercel, not Netlify:** Netlify charged credits for every deploy.

## Gotchas

- In a multi-row insert, supabase-js sends a missing column as `null`, not its default. This once broke chat saving.
- A new domain has to be added in two places: Supabase's redirect URLs and `ALLOWED_ORIGINS` / `VERCEL_ORIGIN` in the functions.
- Sign-in mail goes through a custom SMTP sender set in Supabase → Authentication. Supabase's own sender only reaches its team.
- Sign-in by code needs the code in Supabase's email templates. Whether that was done was never confirmed.
- AI errors about credits usually mean the OpenRouter key's own limit is used up.
- If the project sees no traffic after the trip, Supabase's free plan may pause it.

## Open

- Splitting `index.html` (about 3,200 lines) into several files was suggested as an optional step and not started.
- `packing_checks` is unused and can be dropped.
- Not confirmed on real devices: groceries on two phones at once, drag-to-reorder on a touchscreen.

## Setting up on another computer or Claude account

1. Clone the repo. The `github-personal` name is an SSH alias; see [docs/stack-setup.md](docs/stack-setup.md), section 2.
   Set the local git email.
2. Add the Supabase connection, then sign in to Supabase when asked:

   ```bash
   claude mcp add --transport http --scope user supabase-tignes "https://mcp.supabase.com/mcp?project_ref=chdtjqdqvbyxvnbxcisz"
   ```

3. Nothing else is needed. The app doesn't depend on any Claude account: its AI runs on the OpenRouter key.
