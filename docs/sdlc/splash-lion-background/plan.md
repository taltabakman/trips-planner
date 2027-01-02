# Implementation Plan: Lion Background for Reschedule Splash Screen

- **Spec:** ./spec.md

## Tasks
- [x] 1. Resize and compress the approved alpine lion artwork to `site/lion-bg.jpg` (864×1152, 133.7 KB, JPEG quality 82).
- [x] 2. Update `.gate.splash` and `.splash-panel` CSS in `site/index.html` to layer `lion-bg.jpg` full-bleed with a subtle gradient scrim, hide clashing `.gate-peaks` inside `#lgSplash`, keep drifting `.gate-snow`, and position the frosted card cleanly below the lion's eyes/mane.
- [x] 3. Add `"lion-bg.jpg"` to `SHELL` and bump `VERSION` to `"gazezet-v32"` in `site/sw.js`.
- [x] 4. Verify `node tests/trace.test.mjs`, JS syntax, and Playwright E2E screenshots at phone (`390×844`) and desktop (`1280×800`) widths (`0` console errors, HTTP 200 on `lion-bg.jpg`).
- [x] 5. Write `REVIEW.md` and `bands.yaml`, commit, push to `main`, and verify Vercel `READY` + live `/sw.js` `gazezet-v32`.
