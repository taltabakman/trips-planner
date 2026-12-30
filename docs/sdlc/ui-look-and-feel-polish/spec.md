# Spec: UI Look & Feel Polish (5 Small Upgrades)

- **Intent:** ./intent.md
- **Status:** Approved

## Context & Existing Patterns
- Mobile bottom bar CSS lives at `site/index.html:1244-1248` and `:1422` (`@media (max-width:600px)`).
- Existing frosted glass pattern on sign-in gate (`:594`): `background:color-mix(in srgb,var(--surface) 78%,transparent);-webkit-backdrop-filter:blur(10px) saturate(1.2);backdrop-filter:blur(10px) saturate(1.2)`.
- Existing piste color tokens (`:621-622`): `--g` (green), `--b` (blue), `--r` (red), `--map-lift` (lift purple), `--accent` (primary highlight).
- Merged Eat switch (`#eatSub`) and Today view (`renderToday`, `.td-*`) live in `site/index.html`.

## Proposed Architecture

### 1. Frosted-Glass Mobile Bottom Bar + Tidier Badges (`@media (max-width:600px)`)
- Update `nav.tabs` background to `color-mix(in srgb,var(--surface) 80%,transparent)` with `-webkit-backdrop-filter:blur(14px) saturate(1.3);backdrop-filter:blur(14px) saturate(1.3)` and fallback `var(--surface)` when `backdrop-filter` is unsupported (`@supports`).
- Add `nav.tabs button[aria-selected="true"]::before` top accent bar (`top:-6px; width:24px; height:3px; border-radius:0 0 3px 3px; background:var(--accent)`).
- Position `nav.tabs .count` cleanly at `top:1px; right:3px; left:auto; border:1.5px solid var(--surface); font-variant-numeric:tabular-nums; font-weight:700; padding:0 4px` (removing the cramped `#packCount,#shopCount` left offset hack).

### 2. Matching Alpine Line SVGs (`TD_IC` helper + `#eatSub`)
- Define a small frozen map `TD_IC` of 15px stroke SVGs (`aria-hidden="true"`, `class="td-ic"`) matching `nav.tabs` stroke weight (`stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"`):
  - `ski`, `pin`, `dinner`, `slopes`, `map`, `wine`, `warn`, `snow`, `sun`, `therm`, `eye`, `pack`, `shop`, `plane`, `check`, `card`
- Use `TD_IC` in `#eatSub` (`Village`, `On the slopes`) and throughout `todayAlertHtml`, `todayDinnerHtml`, `todayMeetHtml`, `todaySkiHtml`, and `renderToday`.
- Keep plain emoji inside `todayShareText()` so WhatsApp/clipboard plain-text shares stay readable!

### 3. Mobile Mountain Ridge + Tighter Header (`@media (max-width:600px)`)
- Replace `.ridge{display:none}` with `.ridge{display:block;height:44px;opacity:.75}` so the low mountain silhouette sits subtly behind the mobile header without interfering with text contrast.
- Tighten mobile header spacing slightly: `header.top{padding-block:8px 8px}`, `.hero-row{gap:5px;margin-top:6px}`, `.cd,.hero-row .wx-strip:not([hidden]){min-height:36px}`.

### 4. Native Micro-Motion (Motion-Safe)
- Wrap transitions & animations in `@media (prefers-reduced-motion: no-preference)`:
  - `@keyframes tabLift{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}`
  - Add helper `tabPulse(el)` called on tab switch (`_setTab`) and `Village ↔ Slopes` switch (`_setEatMode`) that applies `.tab-enter` (`animation:tabLift 150ms cubic-bezier(.2,.8,.2,1) both`).
  - Subtle tap press spring: `.btn:active,.td-tile:active,.eat-sub button:active,nav.tabs button:active{transform:scale(.97)}`.

### 5. Piste-Colored Ski Card Polish
- Add `.td-card.ski-pick{border-left:4px solid var(--accent)}` on the primary ski pick card (not applied when showing the backup Alternative or empty state).
- Add pure helper `tdStepHtml(stepText)` that detects the primary piste/lift cue in a step string (`/\b(chair|gondola|lift|bus|shuttle)\b/i` vs `/\bred\b/i` vs `/\bblue\b/i` vs `/\bgreen\b/i`) and prepends a compact `.td-piste` pill with a colored `.td-pdot` (`--map-lift`, `--r`, `--b`, `--g`) before the `esc(stepText)` text. (Text is always escaped via `esc()`, never parsed as HTML.)

### 6. Service Worker
- Bump `VERSION` in `site/sw.js` from `"gazezet-v27"` to `"gazezet-v28"`.

### Alternatives Considered
| Option | Pros | Cons | Decision |
| :--- | :--- | :--- | :--- |
| Keep OS emojis in Today cards | Zero SVG markup | Inconsistent rendering across iOS/Android/Windows vs crisp tab bar SVGs | Rejected |
| Bundle all 5 small upgrades in one pass | Cohesive visual feel in a single deploy & SW bump | Slightly larger CSS diff (~45 lines) | **Chosen** |

## Risks & Mitigations
- **Mobile ridge obscuring header text** -> Cap mobile `.ridge` height at `44px`, opacity `.75`, behind `header.top > .wrap` (`position:relative; z-index:1`).
- **`backdrop-filter` unsupported on older browsers** -> Guard with `@supports (backdrop-filter: blur(1px))` so fallback remains solid `var(--surface)`.
- **Badge overflow on narrow 360px phones (`38/57`)** -> Keep `font-size:9px; padding:0 3px; right:2px` on `<= 600px` and test at `360px` & `390px` widths in Playwright.
- **Reduced-motion accessibility** -> Gate animations & scale springs under `@media (prefers-reduced-motion: no-preference)`.

## Test & Eval Plan
- **Automated checks:**
  - `node tests/trace.test.mjs` (12/12 pass).
  - JS syntax verification (`new Function(...)`) and `_test.html` rebuild.
- **E2E / Browser checks (Playwright MCP on `_test.html`):**
  - Test at `390×844` phone and `1280×800` desktop across **Powder**, **Night ski**, and **Alpenglow**:
    - Verify frosted `backdrop-filter`, active tab `::before` indicator, badge geometry, zero horizontal overflow.
    - Verify mobile `.ridge` visible (`display !== "none"`, height ~44px) and compact header height.
    - Verify inline SVG icons in Today and Eat switcher (`svg.td-ic`), zero raw emojis in card headers.
    - Verify `.ski-pick` left border and `.td-piste` pills on expanded route steps, plus XSS canary (`window.__xss === false`).
    - Verify 0 console errors and 0 warnings.
