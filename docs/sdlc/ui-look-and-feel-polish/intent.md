# Intent: UI Look & Feel Polish (5 Small Upgrades)

- **Status:** Approved
- **Owner:** Tal Tabakman
- **Risk Tier:** Low (client-only CSS + inline SVG icons + route step badge helper in `site/index.html` + `site/sw.js` cache bump to `gazezet-v28`)

## Why
The core **Today** tab and merged **Eat** tab work cleanly, and a few small visual refinements will make the PWA feel cohesive, crisp, and native across iOS, Android, and desktop without changing the existing color scheme.

## What (Desired Outcome)
Ship all 5 look-and-feel upgrades previewed in the mockup:
1. **Frosted-glass mobile bottom bar + tidier badges:** Apply translucent blur (`backdrop-filter: blur(14px) saturate(1.3)`) to `nav.tabs` on mobile (`<= 600px`), add a crisp `3px` accent top indicator on the active tab, and anchor count badges (`0/57`, `0/15`, `7`) cleanly to the upper-right with a subtle surface border so they don't collide with icon strokes.
2. **Matching alpine line SVGs:** Replace OS emojis in the **Today** tab and the **Eat** `Village | On the slopes` segmented switch with crisp monochrome 15px stroke SVGs matching the existing header and bottom navigation icons.
3. **Mobile mountain ridge + compact header:** Restore a subtle, low `.ridge` mountain silhouette behind the mobile header (`<= 600px`) and tighten mobile header/countdown vertical padding so more of **Today** is visible above the fold.
4. **Native micro-motion:** Add a fast `150ms` fade-lift animation when switching tabs or toggling `Village ↔ On the slopes`, plus subtle `scale(0.97)` press feedback on buttons, bottom tabs, and Today tiles (guarded by `@media (prefers-reduced-motion: no-preference)`).
5. **Piste-colored polish on Today's ski card:** Add a subtle `4px` left accent border on the primary ski pick card and small piste-grade / lift badges (`--g`, `--b`, `--r`, `--map-lift`) on numbered route steps in Today's expandable route list.

## Non-Goals
- No changes to the 3 color schemes (`Powder`, `Night ski`, `Alpenglow`) or `:root` palette variables.
- No changes to layout structure, tab order, Supabase queries, or Edge Functions.
- No external icon fonts or CDN assets (pure inline SVGs only).

## Constraints & Guardrails
- Zero build step; single-file `site/index.html` + bump `VERSION` in `site/sw.js` to `"gazezet-v28"`.
- Respect `prefers-reduced-motion: reduce` for all animations and active scale transitions.
- Escape all text inside step formatting via `esc()` before adding safe static piste pill markup.

## Acceptance Criteria
- [ ] All 5 upgrades render cleanly across **Powder**, **Night ski**, and **Alpenglow** themes with zero palette changes.
- [ ] Mobile bottom bar (`390×844`) shows translucent frosted backdrop, active top accent indicator, and non-overlapping `tabular-nums` badges with zero horizontal overflow.
- [ ] Today cards and Eat `Village | On the slopes` switcher use consistent inline stroke SVGs (`aria-hidden="true"`).
- [ ] Mobile header displays a subtle mountain ridge silhouette and trims vertical height cleanly.
- [ ] Tab / Eat switches animate smoothly when motion is allowed, and disable cleanly under `prefers-reduced-motion: reduce`.
- [ ] Today's ski pick card displays the left accent stripe and piste/lift badges on route steps while keeping XSS escaping intact.
- [ ] Verified locally on `_test.html` (phone `390×844` + desktop `1280×800`, 0 console errors) and `node tests/trace.test.mjs` passing.
