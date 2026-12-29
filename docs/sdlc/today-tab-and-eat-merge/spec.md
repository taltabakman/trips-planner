# Spec: "Today" Tab & Merged "Eat" Tab

- **Intent:** ./intent.md
- **Status:** Approved

## Context & Existing Patterns
- `site/index.html` is a single self-contained HTML/CSS/JS file (~3,323 lines) with zero build step.
- **Themes:** `:root` (Powder light), `:root[data-theme="dark"]` + `prefers-color-scheme: dark` (Night ski), and `:root[data-scheme="alpenglow"]` (Alpenglow). All new CSS rules will exclusively reference existing CSS variables (`--bg`, `--surface`, `--sunk`, `--line`, `--fg`, `--muted`, `--accent`, `--accent-fg`, `--g`, `--b`, `--r`, `--shadow`, `--display`, `--body`).
- **Tabs:** `<nav class="tabs" role="tablist">` renders horizontally in the header on desktop and becomes a fixed 6-column bottom bar on `<= 600px` (`grid-template-columns: repeat(6, minmax(0, 1fr))`).
- **Existing global state already loaded on `start(session)`:**
  - `TRIP`, `TRIP_DAYS`, `state` (`plan`, `booked`, `times`, `notes`, `resort`), `R` (village restaurants), `S` (slope venues), `byId()`, `dist()`, `navLink()`, `gdir()`
  - `SKI`, `skiShow(iso)`, `skiTag(iso, p)`, `skiLunch(x)`, `skiWho(p)`
  - `alRows`, `frNow`, `alOpen(true)`, `AL_SEV`, `AL_ICON`
  - `mp` (`mp.meets`, `mp.replies`, `mp.locs`), `ME`, `mpTime()`, `mpRel()`, `mpName()`, `meetOpen(true)`, `meetRender()`
  - `packItems`, `packLoaded`, `packLoad()`
  - `shopItems`, `shopLoaded`, `SHOPS`, `shopLoad()`
  - `WX`, `wxDaily()`, `wxB()`, `wxDeg()`, `wxOpen(true)`
  - `wineOpen(rid)`

## Proposed Architecture

### 1. Navigation & Merged "Eat" Tab
- Replace the 6 buttons in `<nav class="tabs" role="tablist">` with:
  1. `tab-today` (`aria-selected="true"`, `aria-controls="view-today"`) — Sun/compass icon + `Today`
  2. `tab-eat` (`aria-selected="false"`, `aria-controls="view-eat-wrap"`) — Fork/knife icon + `<span class="wide">Restaurants</span><span class="narrow">Eat</span>`
  3. `tab-ski` (`aria-controls="view-ski"`) — `<span class="wide">Ski plan</span><span class="narrow">Ski</span>`
  4. `tab-week` (`aria-controls="view-week"`) — `<span class="wide">My </span>week` + `#planCount`
  5. `tab-pack` (`aria-controls="view-pack"`) — `<span class="wide">Packing</span><span class="narrow">Pack</span>` + `#packCount`
  6. `tab-shop` (`aria-controls="view-shop"`) — `<span class="wide">Groceries</span><span class="narrow">Shop</span>` + `#shopCount`
- Add `<section id="view-today" role="tabpanel" aria-labelledby="tab-today">` as the first visible `<main>` panel.
- Wrap existing `#view-eat` and `#view-slopes` inside `<section id="view-eat-wrap" role="tabpanel" aria-labelledby="tab-eat" hidden>` with a 2-button segmented control (`role="tablist"` / `aria-pressed`) at the top:
  - **Village** (shows count `R.length`, displays `#view-eat`, hides `#view-slopes`, calls `renderList()` and `map.invalidateSize()`)
  - **On the slopes** (shows count `S.length`, hides `#view-eat`, displays `#view-slopes`, calls `initSlopeMap()`, `renderSlopes()`, and `smap.invalidateSize()`)
- Expose helper `setTab(tabId, opts)` and `setEatMode("village" | "slopes")`:
  - Update the stay-pin click handler (currently clicking `#tab-eat` and scrolling `#view-eat .mapbox`) to call `setTab("tab-eat"); setEatMode("village")`.
  - Keep `#view-eat` and `#view-slopes` DOM IDs unchanged so all existing CSS and JS selectors continue working untouched.

### 2. "Today" View (`#view-today` + `renderToday()`)
- Determine the active date in `Europe/Paris` (`new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" })`).
  - Support an optional read-only preview query param `?today=YYYY-MM-DD` (only matching `/^2027-01-0[1-9]|2026-12-\d\d$/`) so local testing on `_test.html` can verify all 4 trip modes cleanly without modifying system clocks.
- Local UI-only view state: `todayState = { alertOpen: false, routeOpen: false, showAlt: false }` (preserved across background Realtime re-renders).
- **Mode Routing:**
  - **Pre-trip (`iso < "2027-01-02"`):**
    - Header: days-to-Tignes badge + formatted date.
    - Top active `warning` or `heads_up` alert banner (collapsible details + `All alerts ›` calling `alOpen(true)`).
    - Readiness 2×2 grid (1-col on narrow mobile):
      - Dinners booked (`booked / 7`, click → `setTab("tab-week")`)
      - My packing list (`packed / total` + progress bar, click → `setTab("tab-pack")`)
      - Shared groceries (`done / total` or item count, click → `setTab("tab-shop")`)
      - Flight risk (`frNow.total_pct%`, out/ret split, click → `alOpen(true)`)
    - Up first card: Sat 2 Jan arrival summary + arrival dinner (`state.plan["2027-01-02"].dinner`).
  - **Arrival (`iso === "2027-01-02"`):**
    - Header: `Day 1 · Arrival` + `Share day` button.
    - Top active alert banner.
    - First-day groceries card: unticked item count, closest supermarket from `SHOPS` (using `dist()` if `state.resort` is set), Google Maps walk link, `Open list` button (`setTab("tab-shop")`).
    - Next Meet up card (shared renderer below).
    - Tonight's Dinner card (shared renderer below).
    - Tomorrow's ski peek (`SKI["2027-01-03"]`, button → `skiShow("2027-01-03")`).
  - **Ski days (`"2027-01-03" <= iso <= "2027-01-08"`):**
    - Header: `Day N · Ski day M` + formatted date + `Share day` button (`navigator.share` with `copyText` fallback).
    - Top active alert banner.
    - **Ski pick card** (from `SKI[iso]`):
      - Pick or Alternative title, `skiTag(iso, p)`, `~km`, short description.
      - Wind & conditions bar using `p.weather` (`gust`, `gust_hi`, `snow`, `feels_top`, `vis_m`) styled with `--g` / `#e39a12` / `--r` to match existing wind bars.
      - Buttons: `Route & lunch ▾` (toggles inline numbered steps, lunch links via `navLink(r)`, and `p.skip`), `Alternative` / `Main pick` toggle, and `Full map ›` (`skiShow(iso)`).
    - **Next Meet up card:**
      - Picks earliest non-cancelled meeting point from `mp.meets`.
      - Shows time (`mpTime`), title, relative time (`mpRel`), note, RSVP pills, `Map ›` (`meetOpen(true)`).
      - For non-creators (`m.created_by !== ME.id`), shows inline `On my way` / `Running late` / `Can’t make it` buttons calling a shared `meetToggleReply(meetId, status)` extracted from `meetAct` so there is zero duplicated Supabase logic.
      - If no active meeting point exists: compact empty card with `Set a meet up` button (`meetOpen(true)`).
    - **Tonight's Dinner card:**
      - Reads `state.plan[iso]?.dinner` → `byId(id)`.
      - Shows restaurant name, reservation time (`state.times[iso+":dinner"]`), walk time (`dist(r).min` when `state.resort` is set), status badge (`Booked` / `Pending` / `Card given`), and note (`state.notes[iso+":dinner"]`).
      - Actions: `Maps ↗` (`navLink(r).href`), `🍷 Wine` (`wineOpen(r.id)`), `Edit` (`setTab("tab-week")`).
      - If no dinner is set: prompt card with `Pick a restaurant` (`setTab("tab-week")`).
  - **Departure (`iso === "2027-01-09"`) / Post-trip (`iso > "2027-01-09"`):**
    - Departure: travel/flight alert, flight risk card, active meet up (if any), and packing check.
    - Post-trip: clean trip-complete card linking to `My week` and `Eat`.

### 3. Live Sync Hooks
- Call `renderToday()` from:
  - `renderAll()` (initial boot & `plan_nights` / `trips` Realtime refresh)
  - `skiLoad()`
  - `alRender()`
  - `meetRender()`
  - `renderPack()` (and trigger `packLoad()` once on startup if not loaded, or display `"Tap to load"` — note `wirePacking(email)` already calls `packLoad()`! Let's verify during Build so counts show immediately).
  - `renderShop()`
- Responsive layout: single-column stack on mobile (`<= 800px`), clean 2-column grid on desktop (`> 800px`) inside `#view-today` matching the mockup.

### Alternatives Considered
| Option | Pros | Cons | Decision |
| :--- | :--- | :--- | :--- |
| Add 7th bottom tab (`Today`) | Zero changes to Village/Slopes | 7 icons on 390px phone makes tap targets ~50px and cramped | Rejected |
| Collapsible top banner above tabs | Keeps 6 existing tabs untouched | Adds vertical scroll overhead on every tab; competes with header weather strip | Rejected |
| **Dedicated `Today` tab + merged `Eat` (`Village \| Slopes`) tab** | **Keeps 6 spacious bottom tabs; gives Today a full-screen home; logically groups all food/drink venues** | **One extra tap to switch from Village to Slopes** | **Chosen** |

## Risks & Mitigations
- **Leaflet map blank tiles when switching Village ↔ Slopes inside merged Eat tab** -> Explicitly call `initSlopeMap()` on first switch to Slopes and `setTimeout(() => map/smap.invalidateSize(), 30)` whenever the Eat tab or its sub-switch changes.
- **XSS from model-generated `ski_plan` / `trip_alerts` / user-entered `meet_points` & notes** -> Escape every dynamic string through `esc()`; never pass raw strings into inline `onclick` attributes (use `data-*` attributes + delegated click listener on `#view-today`).
- **Stale PWA cache on installed phones** -> Bump `VERSION` in `site/sw.js` from `"gazezet-v26"` to `"gazezet-v27"`.
- **Missing data during initial async load** -> Gracefully handle empty `SKI`, `alRows`, `frNow`, `mp.meets`, `packItems`, `shopItems` with clean loading/empty fallbacks and re-render as each loader resolves.

## Test & Eval Plan
- **Unit / Script checks:**
  - `node tests/trace.test.mjs` (confirm 12/12 pass).
  - Verify `site/index.html` inline `<script>` parses with zero syntax errors (`new Function(...)` check in Node).
- **E2E / Browser verification (Playwright MCP against local static server serving `_test.html`):**
  - Generate `site/_test.html`, `site/_fake.js`, `site/_testdata.json` locally (mirroring `build/make_test_harness.py`) and start a temporary local HTTP server.
  - Test at **phone width (`390×844`)** and **desktop width (`1280×800`)**:
    1. Default load lands on **Today** tab; verify 6 bottom tabs on mobile (`Today`, `Eat`, `Ski`, `Week`, `Pack`, `Shop`) and 6 header tabs on desktop.
    2. Test all modes via `?today=` (`2026-12-29` Pre-trip, `2027-01-02` Arrival, `2027-01-03` Storm ski day, `2027-01-04` Sunny ski day, `2027-01-09` Departure).
    3. Test interactions on **Today**: expand alert, toggle Route & lunch, toggle Alternative, open Full map (`skiShow`), click Meet up RSVP pill, open Wine helper, click Share day.
    4. Switch to **Eat** tab → toggle **Village** ↔ **On the slopes**, verify both lists & Leaflet maps render with non-zero dimensions and zero console errors.
    5. Verify all 3 themes (**Powder**, **Night ski**, **Alpenglow**) render cleanly with unchanged theme tokens.
- **Evals / Regression:** N/A (no AI prompts or Edge Functions modified).
