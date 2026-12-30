# Implementation Plan: UI Look & Feel Polish (5 Small Upgrades)

- **Spec:** ./spec.md

## Tasks
- [x] 1. Update mobile header & bottom tab bar CSS in `site/index.html` (frosted glass `@supports` with `-webkit-backdrop-filter`, `3px` active top indicator, right-aligned bordered badges, `44px` mobile `.ridge`, tighter header padding, motion-safe tab fade-lift & tap spring, `.td-ic`, `.td-card.ski-pick`, `.td-piste`/`.td-pdot`).
- [x] 2. Replace emojis in `#eatSub` (`Village | On the slopes`) and `renderToday()` / `todayAlertHtml()` / `todayDinnerHtml()` / `todayMeetHtml()` / `todaySkiHtml()` with crisp inline monochrome stroke SVGs (`TD_IC`), keeping plain emojis in `todayShareText()`.
- [x] 3. Add `tdStepHtml()` piste/lift badge formatting and `.ski-pick` left accent stripe on Today's primary ski pick card, and trigger `tabPulse()` on tab & Eat sub-view switches (clearing `.tab-enter` on `animationend`).
- [x] 4. Bump `VERSION` in `site/sw.js` to `"gazezet-v28"`.
- [x] 5. Verify JS syntax, `node tests/trace.test.mjs`, and Playwright E2E checks on `_test.html` at phone (`360×780`, `390×844`) and desktop (`1280×800`) widths across all 3 themes.
- [x] 6. Run Stage 5 adversarial review (`REVIEW.md`), resolve all 4 warnings, and deploy on explicit human approval.
