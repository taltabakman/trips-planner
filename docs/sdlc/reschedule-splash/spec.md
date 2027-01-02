# Spec: La Gazezet Reschedule Splash Screen

- **Intent:** ./intent.md
- **Status:** Approved

## Context & Existing Patterns
- `site/index.html:584-611` defines the full-screen alpine `.gate`, `.gate-snow`, `.gate-peaks`, `.gate-panel`, `.gate-logo.lg`, and `.lg-sig` styles already used by the sign-in/loading screen (`z-index: 5000`).
- All three themes (`Powder`, `Night ski`, `Alpenglow`) automatically style `.gate` via `--sky1`, `--sky2`, `--ridge-far`, `--ridge-near`, `--snow`, `--flake`, `--surface`, `--line`, `--fg`, `--muted`, `--accent`.

## Proposed Architecture

### 1. Splash Overlay Markup (`#lgSplash` in `site/index.html`)
- Place `<div class="gate splash" id="lgSplash" role="dialog" aria-modal="true" aria-labelledby="lgSplashTitle">` right before `<div class="gate" id="gate">`, reusing `.gate-snow`, `.gate-peaks`, `.gate-panel`, and `.gate-logo.lg` (with unique SVG `defs` IDs `lgTs` / `lgBs`).
- Content inside `.gate-panel`:
  - La Gazezet Ski Club crest SVG
  - Eyebrow badge: `La Gazezet Production`
  - Heading (`#lgSplashTitle`): `Trip <span>Rescheduled</span>`
  - Message paragraph: `Due to Middle East regional misalignments, the trip will be rescheduled.`
  - Secondary note: `Thank you for your patience.`
  - Primary button (`#lgSplashOk`): `Continue to app`
  - Signature: `A La Gazezet production`

### 2. Styling (`.splash-*` CSS in `site/index.html`)
- `.gate.splash{z-index:6000;transition:opacity .25s ease}` and `.gate.splash.out{opacity:0;pointer-events:none}`
- Clean centered layout for `.splash-k` (accent eyebrow), `.splash-body` (15px readable message), `.splash-thanks` (muted italic/warm sign-off), and full-width `.btn.primary` CTA (`min-height:44px`).
- Respect `@media (prefers-reduced-motion:reduce)` (instant dismiss, no snow/crest animation — already covered by `.gate-snow,.gate-logo svg`).

### 3. Behavior & Wiring (inline script in `site/index.html`)
- Immediately wire `#lgSplash` on page parse (before Supabase async auth resolves so it is interactive right away even while data loads in the background):
  - Clicking `#lgSplashOk` or pressing `Escape` adds `.out` and sets `hidden = true` after `250ms` (or immediately if reduced motion).
  - Focus `#lgSplashOk` on load for keyboard/screen-reader accessibility.
  - Shown on every fresh page open (not permanently suppressed in `localStorage`) so anyone reopening the app clearly sees the notice, while staying 1-tap dismissible to view/cancel existing reservations.

### 4. Service Worker
- Bump `VERSION` in `site/sw.js` from `"gazezet-v28"` to `"gazezet-v29"`.

### Alternatives Considered
| Option | Pros | Cons | Decision |
| :--- | :--- | :--- | :--- |
| Full blocking splash (no dismiss) | Impossible to miss | Locks the group out of viewing/cancelling booked dinners & card guarantees | Rejected |
| **Full-screen La Gazezet splash on load with 1-tap "Continue to app"** | **Unmissable branded announcement; still lets group check bookings/alerts** | **One tap to enter app while active** | **Chosen** |
| Small banner inside Today tab | Zero extra tap | Easy to miss; doesn't show before sign-in | Rejected |

## Risks & Mitigations
- **Duplicate SVG `<textPath>` IDs (`#lgTg`/`#lgBg`)** -> Use unique IDs (`#lgTs`, `#lgBs`) on the splash crest SVG.
- **Splash stuck if JS fails before `init()`** -> Wire `#lgSplashOk` in a tiny self-contained listener right at the start of `init()` (before any network/Supabase checks) so dismissing works even offline or if CDN fails.
- **Installed PWA showing old version** -> Bump `site/sw.js` `VERSION` to `gazezet-v29`.

## Test & Eval Plan
- **Automated checks:** `node tests/trace.test.mjs` (12/12 pass) + JS syntax check (`new Function(...)`).
- **E2E / Browser check (Playwright MCP on `_test.html`):**
  - Verify `#lgSplash` is visible on initial load at phone (`390×844`) and desktop (`1280×800`) across Powder, Night ski, and Alpenglow with zero overflow and zero console errors.
  - Verify clicking `Continue to app` (and pressing `Escape`) dismisses `#lgSplash` cleanly and reveals the app underneath.
