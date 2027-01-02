# Spec: Lion Background for Reschedule Splash Screen

- **Intent:** ./intent.md
- **Status:** Approved

## Context & Existing Patterns
- `#lgSplash` (`site/index.html:1513-1528`) reuses `.gate` (`position:fixed; inset:0; z-index:6000`) with `.gate-snow`, `.gate-peaks`, and frosted `.gate-panel`.
- `site/sw.js` caches static assets listed in `SHELL` (`const VERSION = "gazezet-v31"`).

## Proposed Architecture
1. **Asset (`site/lion-bg.jpg`):**
   - Convert the approved generated lion artwork into a compact JPEG (`site/lion-bg.jpg`, max 1200px, optimized for fast mobile load).
2. **Styling (`site/index.html`):**
   - Layer the lion image on `.gate.splash` using a subtle alpine gradient scrim + `url("lion-bg.jpg") center 28% / cover no-repeat` so the lion's face/mane frames cleanly on both portrait mobile and landscape desktop viewports.
   - Hide `.gate-peaks` inside `.gate.splash` (or dim to low opacity) so the mountain vectors don't clash with the lion artwork while keeping `.gate-snow` gently drifting over it.
   - Slightly increase `.splash-panel` frosted backdrop opacity (`color-mix(in srgb, var(--surface) 84%, transparent)`) so text contrast stays rock-solid over the warm amber mane highlights in all 3 themes.
3. **Service Worker (`site/sw.js`):**
   - Add `"lion-bg.jpg"` to `SHELL` and bump `VERSION` to `"gazezet-v32"`.

### Alternatives Considered
| Option | Pros | Cons | Decision |
| :--- | :--- | :--- | :--- |
| Inline SVG silhouette lion | Zero image bytes | Less dramatic/detailed than editorial artwork | Rejected |
| **Optimized full-bleed JPEG artwork on `#lgSplash` with soft scrim + frosted card** | **High visual impact, fast load (~100 KB), preserves text legibility** | **Adds one static asset file** | **Chosen** |

## Risks & Mitigations
- **Heavy PNG slowing first paint on mobile** -> Convert to compressed JPEG (`~100 KB`) before committing to `site/lion-bg.jpg`.
- **Bright mane highlights reducing card text contrast** -> Apply a soft dark-tinted gradient scrim (`rgba(10, 21, 36, 0.35)` to `0.55`) over the image and keep `.splash-panel` at 84% frosted surface opacity.

## Test & Eval Plan
- `node tests/trace.test.mjs` (12/12 pass).
- Playwright E2E check on `_test.html` at phone (`390×844`) and desktop (`1280×800`) across Powder, Night ski, and Alpenglow: verify `lion-bg.jpg` loads with HTTP 200, card text is crisp, click/`Escape` dismiss still works, and 0 console errors.
