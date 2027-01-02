# Implementation Plan: La Gazezet Reschedule Splash Screen

- **Spec:** ./spec.md

## Tasks
- [x] 1. Add `.gate.splash` styles in `site/index.html` reusing existing `.gate` alpine tokens across Powder, Night ski, and Alpenglow (with `prefers-reduced-motion` support).
- [x] 2. Add `#lgSplash` full-screen dialog markup above `#gate` with unique crest SVG IDs (`lgTs`/`lgBs`), La Gazezet Production notice copy, and `Continue to app` dismiss button.
- [x] 3. Wire `#lgSplash` dismiss handler (button click + `Escape` key) at the start of `init()` so it works immediately regardless of auth/network state.
- [x] 4. Bump `VERSION` in `site/sw.js` to `"gazezet-v29"`.
- [x] 5. Verify JS syntax, `node tests/trace.test.mjs`, and Playwright E2E check on `_test.html` (phone `390×844` + desktop `1280×800`, 3 themes, dismiss click + Escape, 0 console errors).
- [x] 6. Complete Stage 5 review (`REVIEW.md`), `bands.yaml`, commit, push to `main`, and verify Vercel `READY` + live `/sw.js` `gazezet-v29`.
