# Intent: "Today" Tab & Merged "Eat" Tab

- **Status:** Approved
- **Owner:** Tal Tabakman
- **Risk Tier:** Low (client-side UI only in `site/index.html` + `site/sw.js` cache bump; no schema, RLS, auth, or Edge Function changes)

## Why
Opening Gazezet Basecamp on a phone during the Tignes ski week currently lands on the Village restaurants list (`tab-eat`), forcing 4–5 taps across **Ski plan**, **Weather**, **Meet up**, **My week**, and **Alerts** to check the day's plan. At the same time, the mobile bottom navigation bar already holds 6 tabs (`Village`, `Slopes`, `Ski plan`, `Week`, `Packing`, `Groceries`), so adding a 7th bottom tab would crowd phone tap targets.

## What (Desired Outcome)
- Add a first-class **Today** tab as the default landing tab so members immediately see what matters right now:
  - **Pre-trip (before 2 Jan 2027):** countdown badge, top active alert (expandable), readiness checklist (dinners booked, private packing progress, shared groceries count, flight risk), and arrival preview.
  - **Arrival day (Sat 2 Jan 2027):** travel/storm alert, first-day groceries & closest supermarket directions, next meeting point, arrival dinner, and tomorrow's ski pick preview.
  - **Ski days (3–8 Jan 2027):** top active alert, today's ski pick (wind/snow stats, expandable lift steps + lunch ideas, alternative toggle, shortcut to full route map), next meeting point with inline 1-tap RSVP, tonight's dinner (time, booking status, note, walking Google Maps, 🍷 Wine helper), and 1-tap Share day summary.
  - **Departure / post-trip (≥ 9 Jan 2027):** graceful departure/wrap-up summary without empty or broken cards.
- Merge **Village** (`Restaurants`) and **On the slopes** (`Slopes`) into a single **Eat** tab with a prominent `Village | On the slopes` segmented switch at the top, preserving the 6-tab mobile bottom navigation bar (`Today · Eat · Ski · Week · Pack · Shop`).
- Keep the existing color scheme and all three built-in themes (**Powder**, **Night ski**, **Alpenglow**) completely unchanged.

## Non-Goals
- No new Supabase tables, columns, migrations, or Edge Function changes.
- No changes to the color palette, theme definitions, or existing branding.
- No expenses feature or planned/booked lunches (explicitly declined in `CLAUDE.md`).
- No refactoring/splitting of `site/index.html` into multiple files in this change.

## Constraints & Guardrails
- Single-file zero-build frontend (`site/index.html`); all model-generated or user-entered text must pass through `esc()`.
- Must remain fully functional offline with the service worker (`site/sw.js` `VERSION` bumped to `gazezet-v27`).
- All existing tab features (Village map + filters, Slopes piste map + filters, Ski plan route sheet, My week editor, Meet up panel, Alerts board, Wine helper, Packing, Groceries, Ask AI) must keep working without regression.
- Mobile bottom tab bar stays at 6 columns (`grid-template-columns: repeat(6, minmax(0, 1fr))`) on `<= 600px` viewports; desktop keeps header tabs.

## Acceptance Criteria
- [ ] App opens on the **Today** tab by default and renders the correct mode for Pre-trip, Arrival, Ski day, and Departure/Post-trip dates (Europe/Paris time).
- [ ] All dynamic Today widgets (ski pick, alerts, flight risk, meet up RSVP, tonight's dinner, packing/groceries counts) render live data and stay in sync when Realtime or local actions update state.
- [ ] Inline Meet up RSVP buttons on Today update `meet_replies` identically to the Meet up panel and stay in sync with it.
- [ ] **Eat** tab smoothly toggles between **Village** and **On the slopes**, resizing both Leaflet maps (`map` and `smap`) cleanly with zero visual glitches.
- [ ] Mobile bottom tab bar shows 6 tabs (`Today`, `Eat`, `Ski`, `Week`, `Pack`, `Shop`) with unchanged theme colors across Powder, Night ski, and Alpenglow.
- [ ] Verified locally on `_test.html` at both phone (`390×844`) and desktop (`1280×800`) viewports with zero console errors, plus `node tests/trace.test.mjs` passing.
- [ ] `site/sw.js` `VERSION` bumped to `gazezet-v27`.
