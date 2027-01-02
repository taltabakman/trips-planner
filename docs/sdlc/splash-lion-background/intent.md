# Intent: Lion Background for Reschedule Splash Screen

- **Status:** Approved
- **Owner:** Tal Tabakman
- **Risk Tier:** Low (client-only static background asset + CSS layer on `#lgSplash` in `site/index.html` + `site/sw.js` cache update to `gazezet-v32`)

## Why
The user wants to add a lion background to the La Gazezet "Trip Rescheduled" splash screen for visual impact and club character.

## What (Desired Outcome)
- Add a tasteful, high-contrast alpine lion artwork (`site/lion-bg.jpg`, optimized web JPEG ~80–150 KB) as the full-bleed background of `#lgSplash` behind the frosted-glass announcement card.
- Keep the La Gazezet crest, "Trip Rescheduled" heading, notice copy, and "Continue to app" button crisp and legible across **Powder**, **Night ski**, and **Alpenglow** themes and on both phone (`390×844`) and desktop (`1280×800`).
- Keep the falling snow subtle overlay intact and cache `lion-bg.jpg` in `site/sw.js` (`gazezet-v32`) for offline PWA opens.

## Non-Goals
- Do not put the lion image behind the main app workspace tabs (keep lists, maps, and schedules clean and scannable unless the user explicitly asks otherwise).
- Do not modify existing theme tokens, Supabase tables, or Edge Functions.

## Constraints & Guardrails
- Compress the asset (JPEG quality ~82, max ~1200px) so the splash loads instantaneously on mobile connections without bloating the repo or SW cache.
- Maintain WCAG AA contrast on all splash text over the frosted card.
- Easy to remove along with `#lgSplash` once new trip dates are set.

## Acceptance Criteria
- [ ] `site/lion-bg.jpg` renders full-bleed (`object-fit: cover` / `background-size: cover`) behind `#lgSplash`'s frosted card on phone (`390×844`) and desktop (`1280×800`) with zero distortion or overflow.
- [ ] Splash text and buttons remain clearly legible across Powder, Night ski, and Alpenglow themes.
- [ ] `site/sw.js` adds `"lion-bg.jpg"` to `SHELL` and bumps `VERSION` to `"gazezet-v32"`.
- [ ] Verified locally on `_test.html` in Playwright with 0 console errors and `node tests/trace.test.mjs` passing.
