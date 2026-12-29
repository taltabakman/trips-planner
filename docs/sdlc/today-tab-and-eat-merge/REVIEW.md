# Review: "Today" Tab & Merged "Eat" Tab

- **Intent:** ./intent.md
- **Spec:** ./spec.md
- **Verdict:** Ready for Human Sign-Off (Approved by user)

## Verification Evidence
- `node tests/trace.test.mjs`: **12 passed, 0 failed** (re-run after final edit).
- Inline JS syntax check (`new Function(...)` on `<script>` in `site/index.html`): **passed** (`REBUILT_OK`).
- E2E / Browser check (Playwright MCP against local `_test.html` at `390×844` phone and `1280×800` desktop):
  - Mobile bottom bar: 6 fixed bottom tabs (`Today`, `Eat`, `Ski`, `Week`, `Pack`, `Shop`), `61×49px` each, zero horizontal overflow.
  - Desktop header tabs: 6 static header tabs + 2-column `#view-today` grid.
  - Modes verified: Pre-trip (`2026-12-29`), Arrival (`2027-01-02`), Ski days (`2027-01-03`, `2027-01-04`), Departure (`2027-01-09`), and invalid `?today=2027-01-99` fallback.
  - Interactions verified: alert expand (`nestedBtnFound: false`), Route & lunch expand (`5` steps), Alternative toggle, Full map sheet (`skiShow`), Meet up inline RSVP (`false->true`), booked dinner `🗺️ Walking Maps ↗`, merged Eat `Village` ↔ `On the slopes` switch with non-zero Leaflet map dimensions (`621×774` desktop, `341×352` mobile slopes).
  - Themes verified: Powder (`rgb(237, 243, 248)`), Night ski (`rgb(10, 21, 36)`), Alpenglow (`rgb(251, 243, 239)`).
  - Security: XSS canary in `fake_supabase.js` rendered escaped (`window.__xss === false`).
  - Console errors/warnings across all 7 navigations: **0 errors, 0 warnings**.

## Findings (Adversarial Review via `sdlc-reviewer`)
- **Blockers / Critical (all fixed and re-verified):**
  1. `navLink(r).short` was undefined on Today's Dinner Maps button → fixed to `🗺️ ${r.zone==="slope"?"Map":"Walking Maps"} ↗` with `title="${esc(nav.title)}"`.
  2. `frNow.total_pct.toFixed(1)` / `return_pct.toFixed(1)` lacked numeric/null coercion → coerced safely with `Number(...)` and null guards.
  3. `r.status` unescaped in `meet-pill` class attribute → escaped via `esc(r.status)`.
- **Warnings / Follow-ups (addressed in same pass):**
  - Aligned ski wind bar thresholds to `70` / `50` km/h (matching Weather panel), guarded null `p.weather`/`p.alternative`, handled zero visibility (`vis_m === 0`), and handled `"0"` snow / `fresh_cm`.
  - Guarded slope dinners from showing village walk times; added `On skis` metadata.
  - Preserved Village map pan position after first visible center and added deferred `smap.fitBounds` fallback.
  - Validated `?today=` round-trip calendar dates and replaced nested `<button>` inside `role="button"` on `.td-alert` with a proper `<button class="td-alert-btn">` header row.
  - Improved dark-mode amber contrast (`#e39a12`), null-safe alert sorting, upcoming meet-up preference, and Departure packing `packLoaded` guard.

## Human Sign-Off Required
- [x] Confirm high-risk paths reviewed (no auth, migrations, secrets, external APIs, or billing touched; client-only UI + service worker cache bump `gazezet-v27`)
- [x] Approve merge / production deployment (user approved)
