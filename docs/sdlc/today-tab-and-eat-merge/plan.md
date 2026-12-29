# Implementation Plan: "Today" Tab & Merged "Eat" Tab

- **Spec:** ./spec.md

## Tasks
- [x] 1. Add scoped CSS styles for `#view-today` and the `#eatSub` segmented switch in `site/index.html` using existing CSS variables only (preserving Powder, Night ski, and Alpenglow).
- [x] 2. Update `<nav class="tabs">` to the 6-tab layout (`Today`, `Eat`, `Ski`, `Week`, `Pack`, `Shop`), add `#view-today`, and wrap `#view-eat` + `#view-slopes` inside `#view-eat-wrap` with the `Village | On the slopes` switch.
- [x] 3. Implement `setTab()`, `setEatMode()`, `meetToggleReply()`, and `renderToday()` (Pre-trip, Arrival, Ski day, Departure/Post-trip, expandable alert, inline route/alternative, Meet up RSVP, Tonight's dinner, Share day) and wire live re-render hooks across `renderAll`, `skiLoad`, `alRender`, `meetRender`, `renderPack`, and `renderShop`.
- [x] 4. Bump `VERSION` in `site/sw.js` to `"gazezet-v27"`.
- [x] 5. Verify JS syntax, `node tests/trace.test.mjs`, and Playwright browser E2E checks on `_test.html` at phone (`390×844`) and desktop (`1280×800`) widths across trip modes and themes.
- [x] 6. Run Stage 5 adversarial review (`REVIEW.md`), fix all review findings, and deploy on explicit human approval.
