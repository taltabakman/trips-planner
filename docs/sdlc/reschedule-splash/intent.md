# Intent: La Gazezet Reschedule Splash Screen

- **Status:** Approved
- **Owner:** Tal Tabakman
- **Risk Tier:** Low (client-only full-screen announcement overlay in `site/index.html` + `site/sw.js` cache bump to `gazezet-v29`)

## Why
The Tignes ski trip needs to be rescheduled due to Middle East regional misalignments. Anyone opening Gazezet Basecamp should immediately see a clear, branded La Gazezet production notice before interacting with the app.

## What (Desired Outcome)
- Display a full-screen alpine splash screen on app open styled with the existing La Gazezet crest, falling snow, mountain peaks, and frosted card (matching all 3 existing color schemes: **Powder**, **Night ski**, **Alpenglow**).
- Clear, polished notice copy:
  - Eyebrow / signature: **La Gazezet Production** (`A La Gazezet production`)
  - Headline: **Trip Rescheduled**
  - Body: **Due to Middle East regional misalignments, the trip will be rescheduled. Thank you for your patience.**
- Include a clean **Continue to app** button (and Escape key support) so members can dismiss the splash for the current visit and still access their existing dinner bookings (e.g. to cancel/modify reservations), packing list, and alerts.

## Non-Goals
- Do not delete, alter, or hide any existing trip data, dinner bookings, Supabase tables, or Edge Functions.
- Do not change the existing color scheme or authentication flow.

## Constraints & Guardrails
- Zero build step; single-file `site/index.html` + bump `VERSION` in `site/sw.js` to `"gazezet-v29"`.
- Must be accessible (`role="dialog"`, `aria-modal="true"`, focusable primary dismiss button, `Escape` to dismiss, `prefers-reduced-motion` respected).
- Unique SVG `<defs>` IDs on the splash crest so they do not conflict with `#gate` or header `<textPath>` IDs.
- Easy to remove cleanly in one diff once new trip dates are set.

## Acceptance Criteria
- [ ] Opening the app immediately displays the full-screen La Gazezet reschedule splash above `#gate` and the main app (even before sign-in).
- [ ] Splash renders cleanly on phone (`390×844`) and desktop (`1280×800`) across **Powder**, **Night ski**, and **Alpenglow** themes with zero overflow or console errors.
- [ ] Clicking **Continue to app** (or pressing `Escape`) dismisses the splash cleanly and restores access to the app (or sign-in gate).
- [ ] `site/sw.js` `VERSION` bumped to `gazezet-v29`.
