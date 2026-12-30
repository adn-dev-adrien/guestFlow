# WordPress connector — lean pass (stale quote, lazy config, one proof of work, shared helpers)

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/wordpress-connector-lean-pass` (one branch per lot, §7.4) |
| **Created** | 2026-12-18 |
| **Author** | Adrien |
| **Related PR** | (one per lot, linked once opened) |
| **Amends** | [wordpress-plugin.md](wordpress-plugin.md) rule 31 (where the proof of work lives), §4.1 and §4.3; [gift-vouchers.md](../gift-vouchers/gift-vouchers.md) §4 (proxy row); [terms-acceptance-record.md](../reservations/terms-acceptance-record.md) §4 (proxy row) |

---

## 1. Context

The connector `integrations/wordpress/guestflow-booking/` (≈ 9 000 lines of plain PHP and ES, no build) grew one tunnel at a
time: the stay drawer (`integrations/wordpress/guestflow-booking/blocks/booking/view.js`, 1 904 lines), the gift voucher
purchase, the session booking, the contact form. A code audit on 2026-12-18 found one visitor-facing bug, one cost paid
on every request, and logic written two or three times. Each finding was checked against the code; the corrections are
in §1.1.

**A — Stale quote (bug).** `recompute()` in `integrations/wordpress/guestflow-booking/blocks/booking/view.js` (L1384)
applies every `/quote` answer with no sequence guard. It is called directly at L1006 (insurance yes/no), L1054 and L1060
(voucher code applied / cleared), L1108 (promo code), L1834 (promo refused at send), L1899 (first paint), and through the
400 ms `scheduleQuote()` debounce elsewhere (L1379; dates, times, guests, options). Two quotes in flight can come back in
either order; a late older answer overwrites `lastQuote`, the summary, the bar amount and the « Payer %s » label
(L1204). GuestFlow re-prices on submit, so the amount charged is right — the amount shown is not. The two other tunnels
already guard: `quoteSeq` in `integrations/wordpress/guestflow-booking/blocks/session-booking/view.js` (L504-514),
`priceSeq` in `integrations/wordpress/guestflow-booking/blocks/gift-voucher/view.js` (L557-561).

**B — The runtime config is built on every request.** `GF_Blocks::register()` is hooked on `init`
(`integrations/wordpress/guestflow-booking/includes/class-gf-blocks.php` L30) and calls
`wp_localize_script('gf-runtime', 'GFBooking', $this->runtime_config())` (L56). `runtime_config()` (L116-500) runs 319
`__()` lookups, `wp_create_nonce()`, one settings read, the detected-pages transient, four page-URL lookups of which three
go through `GF_Settings::in_current_language()` → `url_to_postid()` + `pll_get_post()` when Polylang is active
(`integrations/wordpress/guestflow-booking/includes/class-gf-settings.php` L197-212). `init` runs on every WordPress
request: every page of the site (with or without a block), every admin page, and every `/wp-json/guestflow/v1/*` call —
each `/quote`, each availability read. The config is only *printed* when `gf-runtime` is enqueued. Separately,
`proxy_get()` (`integrations/wordpress/guestflow-booking/includes/class-gf-rest-proxy.php` L699) sends no `Cache-Control`
on its cached reads, so the browser refetches the catalogue on every page.

**C — The proof of work is written three times.** `GF.voucherProof()` in
`integrations/wordpress/guestflow-booking/assets/voucher-parts.js` (L38-65 solver, L363-408 lifecycle) is used by the gift
voucher and session tunnels. `integrations/wordpress/guestflow-booking/blocks/booking/view.js` (L1651-1721 + the send at
L1766-1790) and `integrations/wordpress/guestflow-booking/assets/contact-form.js` (L134-190 + L234-252) carry line-for-line
copies. The retry-once condition differs per caller (§3 rule 5).

**D — Small helpers copied per block.** `queryParam` ×3 (booking, gift-voucher, session); `pad` ×3 (booking, calendar,
session's `two`); `isoOf` / `firstOfMonth` / `addMonths` ×2 (booking, calendar); « is it https » before a payment
redirect ×3 (booking L1851, gift-voucher L764, session L769); `EMAIL_RE` ×2 (gift-voucher, session); reduced-motion
`scrollIntoView` ×2 (session `scrollTo` L49, `assets/voucher-card.js` L418); the `res.status >= 200 && res.status < 300 &&
res.body && res.body.data` test 21 times; the Monday-first month grid ×3 (booking L527, calendar L28, session L382 — the
session's weekday cells lack the `aria-hidden` the two others carry); the return-page poll loop ×3 (booking L176,
gift-voucher L908, session L88).

**E — The proxy is hand-written route by route.** 33 routes (`register_routes()`, L70-239; seven are already registered
from two small tables), 10 POST handlers that differ only by upstream path and field whitelist (`/gift-vouchers/check`
among them), 8 cached GETs that differ by path and TTL (`/terms/{n}` among them), `get_campaign_visual()` and `get_voucher_logo()` identical but for the MIME type and the parameter
pattern, and `GF_Shortcodes::fetch()` (`integrations/wordpress/guestflow-booking/includes/class-gf-shortcodes.php`
L243-257) re-implements the read-through cache of `proxy_get()`. **There is no PHP test suite and no PHP on the Mac**
(`php -l` runs nowhere: neither `npm run verify` nor `ci lite`). The only proxy test parses the PHP source
(`client/src/__tests__/wordpress-connector/wordpress-proxy.billing.test.js`).

**F — Dead code.** The proxy routes `POST /gift-vouchers/check` (L195-199, handler L390-394) and
`GET /terms/(?P<version>\d+)` (L106-110, handler L293-297) have no caller in this repository nor in the site repository
(`solio-site`); `GF_Language::is_multilingual()`
(`integrations/wordpress/guestflow-booking/includes/class-gf-language.php` L56-69) has none either — the site's language
switcher checks Polylang itself (its `gf-i18n.php` mu-plugin, in the site repository). The upstream endpoints stay: GuestFlow's
`POST /public/v1/gift-vouchers/check` and `GET /public/v1/terms/:version` keep their own tests.

**G — `blocks/booking/view.js` holds seven jobs in one closure** (return page, availability state, calendar, guests,
options and resources, voucher/promo/insurance, contact + send). The 1 500-line cap of
`specs/tech/architecture-boundaries.md` does not apply here: `scripts/architecture/check.mjs` measures `server/` and
`client/` only.

### 1.1 Audit facts corrected while writing

- The proxy registers **33** routes, not 26; 7 already come from tables (`use`, `use/slots`, `use/quote`, `use/confirm`,
  `sessions/slots`, `sessions/quote`, `sessions/confirm`).
- `runtime_config()` makes one settings read (`get_option` of the single settings array, autoloaded) plus one transient,
  not ~10 `get_option`; the dear part is `url_to_postid()` under Polylang and the 319 `__()`.
- The editor scripts depend on `gf-runtime` but **never read `GFBooking`** (no `GF` reference in any
  `integrations/wordpress/guestflow-booking/blocks/*/editor.js`): the editor needs no config at all.
- Reduced-motion `scrollIntoView` is written twice, not three times (the booking block's `reducedMotion()` drives a
  cross-fade, not a scroll).
- The success test of an API answer appears 21 times (one of them already a local `ok()` in the session block).

## 2. Goal

The site behaves exactly as today for a visitor, except that the stay drawer always shows the price of the visitor's
latest choices; every page and every connector call stops paying for a config it does not print; and the connector
carries one copy of each piece of logic, so the next fix is made once.

## 3. Functional rules

Each rule names its lot (§7.4). A rule whose lot is not merged yet carries `> **Pending**` under it once the spec is
Approved (`specs/tech/spec-rule-coverage.md`).

1. **The newest quote wins (lot 1, fixes A).** Each `recompute()` of the stay drawer clears the pending debounce and takes
   a sequence number; an answer whose number is not the latest asked is dropped untouched — no summary, bar amount,
   « Payer %s » label, calendar message, `forgetAvailability()`, cot count or audience event comes from it. Same pattern as
   `quoteSeq` / `priceSeq`. *Identical for the visitor:* every answer that is still the latest renders exactly as today;
   a stale one simply never shows.
2. **Unused proxy code is removed (lot 1, F).** The routes `POST /wp-json/guestflow/v1/gift-vouchers/check` and
   `GET /wp-json/guestflow/v1/terms/{n}`, their handlers `post_voucher_check()` and `get_terms_version()`, and
   `GF_Language::is_multilingual()` are deleted. `GET /terms` (the current version) stays. *Identical for the visitor:*
   nothing calls them; a stray call now answers WordPress's own `404 rest_no_route`.
   > **Sans test** — removal of uncalled code; the PR proves the absence of callers by `grep` over this repository and
   > `solio-site`.
3. **The runtime config is built only for a page that prints it (lot 2, B).** `wp_register_script('gf-runtime', …)` stays
   on `init`. The `wp_localize_script('gf-runtime', 'GFBooking', …)` call moves into one `GF_Blocks` method hooked on
   `wp_print_scripts` and `wp_print_footer_scripts`, both at priority 1 (before core prints at 10 / 20). The method builds
   the config only when `wp_script_is('gf-runtime', 'enqueued')` is true (WordPress counts a script enqueued as another's
   dependency) and only once per request (a static flag). The editor scripts drop their unused `gf-runtime` dependency,
   so no admin screen needs the config. `runtime_config()`'s content and the `'key' => __('…'` layout of the i18n map
   (read by `frenchStrings()` in `client/src/__tests__/wordpress-connector/wordpressBookingFixtures.js`) are unchanged. *Identical for the
   visitor:* the page source holds the same `var GFBooking = {…}` (nonce aside) right before `assets/runtime.js`.
   > **Sans test** — WordPress hook order cannot run without PHP; verified by the manual checklist of §7.2.
4. **The catalogue reads may be kept by the browser for five minutes (lot 2, B).** A `200` from `proxy_get()` for
   `GET /properties`, `/properties/{id}`, `/properties/{id}/options` and `/properties/{id}/resources` carries
   `Cache-Control: private, max-age=300`. Every other route is unchanged: availability (rule 36 of
   [wordpress-plugin.md](wordpress-plugin.md) reloads it after a refused quote and must reach the server), `/terms` (a stale
   version costs a `409`), the voucher offer, the session resources, the challenge, every status and every write. Safe next
   to the existing caches: the four answers depend on neither cookie nor nonce (public `permission_callback`, the nonce is
   ignored for an anonymous visitor), the language is in the URL (`?lang=`, `GF.api`), `private` keeps shared proxies out,
   and none carries a price (prices come from `POST /quote`, never cached). Worst staleness grows from the transient TTL to
   TTL + 5 min for labels, capacities and option lists — the quote and the request are judged by GuestFlow anyway.
   *Identical for the visitor*, except a second page of the site opens its block without waiting for those four reads.
5. **One proof of work (lot 3, C).** `GF.proof()` in `integrations/wordpress/guestflow-booking/assets/runtime.js` replaces
   `GF.voucherProof()` and the two copies; same API (`wake`, `observe(root)`, `attach(body, { solving, sending })`,
   `spend`) plus `retryable(res)`. Same timings and order: challenge fetched when the form is in view or touched, solved in
   the Worker with the on-page fallback, request held until 3.2 s after the challenge, re-fetched after 14 min, a fresh one
   prepared after every send, « Vérification… » only while unsolved. `retryable(res)` is true for `CHALLENGE_INVALID` or
   `PROOF_INVALID` whose `details[0].issue` is not `'missing'` (Q1). Against today's GuestFlow this is each caller's
   current behaviour: the booking and contact routes answer `CHALLENGE_INVALID` with `details[0].issue` ∈ `missing ·
   forged · expired · tooFast · wrong · used · tooEasy` (`server/src/plugins/website-booking/controllers/publicChallengeController.js`
   L75 and L83) and never `PROOF_INVALID`; the voucher routes answer `CHALLENGE_INVALID` with no `details`
   (`server/src/plugins/gift-vouchers/controllers/publicOrdersController.js`,
   `server/src/plugins/gift-vouchers/controllers/publicUseController.js` L35) and the session confirm `PROOF_INVALID` with
   no `details` (`server/src/plugins/hourly-resources/publicSessionController.js` L72), so each keeps retrying exactly when it
   does today. Rule 31 of [wordpress-plugin.md](wordpress-plugin.md) is amended to name `GF.proof()`. It lives in
   `runtime.js` because every block and the contact form load it, and the Vitest harness loads it first; not in
   `assets/pow.js`, which also runs inside the Worker. *Identical for the visitor.*
6. **Shared helpers (lot 3, D).** `runtime.js` gains `GF.query(name)`, `GF.isoOf(date)`, `GF.addMonths(date, n)` (first of
   the month), `GF.ok(res)` (the answer's `data` on a 2xx, else `null`), `GF.httpsUrl(url)` (true only for a parsable
   `https:` URL), `GF.EMAIL_RE`, `GF.scrollTo(node)` (`block: 'center'`, `smooth` unless `prefers-reduced-motion: reduce`),
   `GF.monthGrid(year, month, dayCell)` (Monday-first, weekday headings `aria-hidden`, leading empty cells, one
   `dayCell(iso, day)` callback per day) and `GF.poll(step, { every, tries, onGiveUp })` (`step` returns a promise of `true`
   to stop). Each copy listed in §1 D is replaced; local helpers that only one file uses stay local. *Identical for the
   visitor*, with one deliberate exception: the session calendar's weekday headings become `aria-hidden`, so a screen
   reader no longer reads seven abbreviations before the days — as the booking and calendar blocks already do. Nothing
   moves on screen.
7. **(Struck, Q2 — lot 4 dropped)** The availability state of the stay drawer stays in `view.js`.
   > **Sans test** — struck: nothing built.
8. **The proxy reads its routes from a table (lot 5, E — full rewrite, Q3).** A `ROUTES` constant in
   `integrations/wordpress/guestflow-booking/includes/class-gf-rest-proxy.php` lists the 33 routes, one per line: method,
   route pattern, permission (`public` or `nonce`), kind and target. `read` (cached GET: upstream path, TTL setting or
   seconds, browser age, forwarded query params), `live` (GET relayed at once, `no-store`), `post` (POST relayed with a
   field whitelist and its casts, or `'*'` for `/quote`) are served by one `forward()`; `register_routes()` is one loop.
   `relay_binary()` / `relay_image()` replace the shared body of the PDF, front, visual and logo handlers;
   `GF_Cache::remember()` replaces the read-through of `proxy_get()` and `GF_Shortcodes::fetch()`. Ten routes keep a
   dedicated handler (kind `own`), their text unchanged because the table cannot say what they do: `/booking-requests`
   (drops `termsAcceptance` / `acceptedAt`), `/contact-messages` (raw `guests` / `website`, language), both `/pay`
   (different token and `returnPath` rules), `/booking-requests/{id}/status` (token param, no `no-store`), the order read, the
   PDF, the front, the visual and the logo (their own refusals). *Identical for the visitor and for GuestFlow:* every route
   keeps its method, pattern, permission, upstream path, forwarded fields with their casts, TTL and headers — pinned by the
   route-table test of §7.1, which also fingerprints the dedicated handlers and the helpers that decide what a browser may
   send upstream (`voucher_fields`, `is_site_path`, `is_token`, `relay`, `verify_nonce`…).
   `forward()` takes `{id}` and `{ref}` from the URL's own groups (`get_url_params()`), never from the merged request
   parameters: a `?ref=` in the query string would otherwise win over the route pattern and reach the upstream path
   (review of 2026-12-18; the two status relays did so before the table too).

9. **(Q4) A PHP syntax check guards every connector change.** `ci lite` (`.github/workflows/ci-lite.yml`, `ubuntu-latest`
   ships PHP) runs `php -l` on every `integrations/wordpress/guestflow-booking/**/*.php`. A connector with a syntax error
   would otherwise reach the site through the self-update and take every page down.
   > **Sans test** — workflow configuration: proven by the step's own red on a deliberately broken file in the PR; `server/src/tests/ci-lite-php-lint.unit.test.js` pins the step's presence and place.

10. **A dedicated handler reads a route group from the URL only (2026-12-25, loop dec3).** `post_session_request` takes `ref` from `get_url_params()`, as `forward()` does (rule 8): `$request['ref']` reads the JSON body first and a body `ref` would replace the 32-hex group the route checked.
    Test: `server/src/tests/wordpress-connector/wordpress-proxy-url-params.unit.test.js`.

**Edge cases:**
- Two quotes in flight, the latest one fails (`5xx`, `409`) → the error shows; the older success is dropped (rule 1).
- A quote in flight when the dates are cleared → the cleared state stands; the late answer is dropped (the clearing path
  takes a sequence number too).
- A theme or plugin enqueues a script that depends on `gf-runtime` in the head → `wp_print_scripts` builds the config
  before the head prints it (rule 3).
- The block editor's iframe prints block assets through `wp_print_footer_scripts` → the same callback runs; with the
  editor dependency gone it finds nothing enqueued and builds nothing.
- Page with no block and no contact form → no config built, no nonce created (rule 3).
- A visitor keeps a property page open past the browser's 5 minutes → the next read goes to WordPress as today (rule 4).
- `GF.proof()` with no Worker and no `GFPow` → the request goes without a proof, GuestFlow decides, as today (rule 5).

---

## 4. Architecture

> **Fat backend, thin frontend — unchanged.** No rule moves; the connector keeps relaying and rendering. Nothing in
> `server/`, `client/src/` (outside tests) or `control-plane/` changes.

> **Architecture map.** No file is added, moved or removed in the connector; `docs/architecture/model.mjs` maps
> `integrations/wordpress/guestflow-booking/assets/**` and the `class-gf-*.php` includes by glob and needs no edit. Each lot
> still runs `npm run docs:check`.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| (all) | — | — | None. Read only to settle rule 5: `server/src/plugins/website-booking/controllers/publicChallengeController.js`, `server/src/domains/settings/utils/proofOfWorkGuard.js`. |

### 4.2 Client side (`client/src/`) — tests only

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| tests | `client/src/__tests__/wordpress-connector/wordpress-booking-view.stale-quote.test.js` (planned, lot 1) | C | Rule 1. |
| tests | `client/src/__tests__/wordpress-connector/wordpress-proxy.cache-control.test.js` (planned, lot 2) | C | Rule 4, parsed from the PHP source like `client/src/__tests__/wordpress-connector/wordpress-proxy.billing.test.js`. |
| tests | `client/src/__tests__/wordpress-connector/wordpress-runtime.proof.test.js` (planned, lot 3) | C | Rule 5: `retryable()` table, one retry then stop, `spend` after each send, fallback without Worker. |
| tests | `client/src/__tests__/wordpress-connector/wordpress-runtime.helpers.test.js` (planned, lot 3) | C | Rule 6: `isoOf`, `addMonths` across December, `httpsUrl`, `ok`, `monthGrid` lead cells + `aria-hidden`, `poll` stop / give up. |
| tests | `client/src/__tests__/wordpress-connector/wordpress-proxy.routes.test.js` + `client/src/__tests__/wordpress-connector/wordpressProxyRoutes.frozen.json` + `client/src/__tests__/wordpress-connector/wordpressProxyRoutes.js` | C | Rule 8: the route table equals the frozen list (§7.1); the `.js` reads the PHP as text (table, method bodies). |
| tests | `client/src/__tests__/wordpress-connector/wordpress-proxy.billing.test.js` | T (lot 5) | Reads `billing` from the `ROUTES` lines instead of named handler bodies. |
| tests | `client/src/__tests__/wordpress-connector/wordpressBookingFixtures.js` | — | Unchanged: already loads `integrations/wordpress/guestflow-booking/assets/runtime.js` before every block (L64). |

### 4.3 Connector (`integrations/wordpress/guestflow-booking/`)

| File | Lot | T/C | Responsibility |
|---|---|---|---|
| `integrations/wordpress/guestflow-booking/blocks/booking/view.js` | 1, 3, 4 | T | Sequence guard in `recompute()`; uses `GF.proof`, `GF.query`, `GF.isoOf`, `GF.addMonths`, `GF.ok`, `GF.httpsUrl`, `GF.monthGrid`, `GF.poll`; (lot 4) `GF.stayAvailability`. |
| `integrations/wordpress/guestflow-booking/includes/class-gf-rest-proxy.php` | 1, 2, 5 | T | Two routes removed; `Cache-Control` on four reads; (lot 5) `ROUTES` + `forward()` + `relay_binary()`. |
| `integrations/wordpress/guestflow-booking/includes/class-gf-language.php` | 1 | T | `is_multilingual()` removed. |
| `integrations/wordpress/guestflow-booking/includes/class-gf-blocks.php` | 2 | T | Localize moved to the print hooks; editor deps without `gf-runtime`. |
| `integrations/wordpress/guestflow-booking/assets/runtime.js` | 3, 4 | T | `GF.proof` and the helpers of rule 6; (lot 4) `GF.stayAvailability`. |
| `integrations/wordpress/guestflow-booking/assets/voucher-parts.js` | 3 | T | `GF.voucherProof` and its solver removed (moved). |
| `integrations/wordpress/guestflow-booking/assets/contact-form.js` | 3 | T | Uses `GF.proof`, `GF.ok`. |
| `integrations/wordpress/guestflow-booking/blocks/gift-voucher/view.js` | 3 | T | `GF.proof`, `GF.query`, `GF.ok`, `GF.httpsUrl`, `GF.EMAIL_RE`, `GF.poll`. |
| `integrations/wordpress/guestflow-booking/blocks/session-booking/view.js` | 3 | T | Same, plus `GF.scrollTo`, `GF.monthGrid` (weekday `aria-hidden`). |
| `integrations/wordpress/guestflow-booking/blocks/calendar/view.js` | 3 | T | `GF.isoOf`, `GF.addMonths`, `GF.monthGrid`. |
| `integrations/wordpress/guestflow-booking/assets/voucher-card.js` | 3 | T | `GF.scrollTo`. |
| `integrations/wordpress/guestflow-booking/includes/class-gf-cache.php` | 5 | T | `remember()`. |
| `integrations/wordpress/guestflow-booking/includes/class-gf-shortcodes.php` | 5 | T | `fetch()` through `GF_Cache::remember()`. |
| `.github/workflows/ci-lite.yml` + `specs/tech/ci-lite-local-proof.md` | 1 (if Q4) | T | `php -l` step and its rule. |

Script order is unchanged: `gf-runtime` stays the first dependency of every view script and of `gf-contact-form`;
`gf-pow` stays a dependency of the booking, voucher, session and contact scripts (`GF.proof` reads `window.GFPow` and
`GF.powWorkerUrl` at call time, not at load). `integrations/wordpress/guestflow-booking/assets/runtime.js` grows by ≈ 1.5 KB unminified for the calendar and properties
pages that do not need the proof — accepted over a new file, which would add a request on the pages that do.

**Component reuse:** not applicable (no React component); the connector's shared layer is `integrations/wordpress/guestflow-booking/assets/runtime.js`, extended.

### 4.4 API contract

No GuestFlow endpoint changes. Connector routes: rule 2 removes two; rule 4 adds a response header on four; rule 8
changes none.

---

## 5. Data model

None. No option, transient or table changes; the transient keys of `GF_Cache::key()` stay as they are (lot 5 keeps them).

## 6. UI / UX

No visual change. The only visitor-visible difference is rule 1: the summary, the sticky bar and the « Payer %s » button
always show the latest quote. Rule 6 adds `aria-hidden` to the session calendar's weekday headings (screen readers only).
Mobile, tablet and desktop layouts, the drawer, focus order and motion are untouched; `GF.scrollTo` keeps the
reduced-motion behaviour of the two copies it replaces.

## 7. Test plan

### 7.1 Automated (Vitest, `cd client && npx vitest run src/__tests__/wordpress-`)

Existing block suites that must stay green unchanged: the 13 `client/src/__tests__/wordpress-connector/wordpress-booking-view.*.test.js`,
`wordpress-calendar-view.weekdays.test.js`, the 13 `wordpress-gift-voucher*.test.js`, the 11
`wordpress-session-booking*.test.js`, `wordpress-promo-code.site.test.js`, `client/src/__tests__/wordpress-connector/wordpress-proxy.billing.test.js`.

- **Lot 1 — `client/src/__tests__/wordpress-connector/wordpress-booking-view.stale-quote.test.js`** (rule 1). Fake timers as in
  `wordpress-booking-view.fake-timers.test.js`; the `/quote` route returns promises the test resolves by hand
  (`loadBlock` wraps the route's answer in `Promise.resolve`, which adopts a pending promise). Pick two dates, advance
  500 ms → quote A pending; add an adult, advance 500 ms → quote B pending; resolve B (`totalStayPrice` 999) then A (310):
  the bar and the summary read 999 €. A second case: B fails with `409`, A succeeds late → the error stays, no 310.
  Fails on today's code.
- **Lot 2 — `client/src/__tests__/wordpress-connector/wordpress-proxy.cache-control.test.js`** (rule 4): the four catalogue handlers pass the
  browser age to `proxy_get()`, availability / terms / offer / session resources do not.
- **Lot 3 — `client/src/__tests__/wordpress-connector/wordpress-runtime.proof.test.js`** (rule 5): `retryable()` over the seven `issue`s,
  `missing`, no `details`, `PROOF_INVALID`, another code; a booking send refused `CHALLENGE_INVALID`/`expired` is retried
  once with a fresh challenge and not a third time; refused `missing` is not retried; the challenge is re-fetched after
  each send. **`client/src/__tests__/wordpress-connector/wordpress-runtime.helpers.test.js`** (rule 6).
- **Lot 5 — `client/src/__tests__/wordpress-connector/wordpress-proxy.routes.test.js`** (rule 8). Before the rewrite, a throwaway script reads
  today's `class-gf-rest-proxy.php` and writes `wordpressProxyRoutes.frozen.json`: one entry per route — method, route
  regex, permission, upstream path (or « own handler »), field whitelist with casts, TTL source (`cache_ttl`,
  `availability_cache_ttl`, constant), extra headers. The entries are checked by eye against the file in the PR. The test
  then parses the `ROUTES` lines (one route per line, a format chosen to be parsed) plus the hand-written registrations and
  asserts equality with the frozen list. This catches a swapped permission, a lost field, a wrong upstream; it cannot catch
  a PHP runtime error, hence Q4.

### 7.2 Manual — on a local or staging WordPress, never the live site

Run on the connector built from the lot's branch (`integrations/wordpress/guestflow-booking/bin/make-zip.sh`), Polylang
on with FR + EN, against a GuestFlow dev server.

**Lot 1**
- [ ] Stay drawer: pick dates, then click « + » on adults three times quickly, then the insurance « Oui »: the bar and
  « Payer %s » end on the price of the final state (compare with GuestFlow's devis for the same stay).
- [ ] DevTools network throttled « Slow 3G »: same sequence, same outcome.
- [ ] `curl -X POST …/wp-json/guestflow/v1/gift-vouchers/check` → `404 rest_no_route`; the gift voucher, « Utiliser un bon
  cadeau » and CGV pages work.

**Lot 2 — before/after, same machine, same data**
- [ ] Page source of a lodging page (FR and `/en/`): `var GFBooking = {` appears once, right before
  `assets/runtime.js`; `i18n`, `lang`, `locale`, `cgvPageUrl`, `bookingPageUrl`, `giftVoucherPageUrl`, `sessionPageUrl`
  identical to before (diff the JSON, nonce aside).
- [ ] Same on the gift voucher page, the « Réserver une séance » page and the page holding `[guestflow_contact]`.
- [ ] A page with no block (home without the contact form, a blog post): no `GFBooking` in the source.
- [ ] Block editor: insert and preview each of the six blocks; no console error; settings sidebar works.
- [ ] Timing: 30 × `curl -s -o /dev/null -w '%{time_starttransfer}\n' '…/wp-json/guestflow/v1/properties/1?lang=en'` (a
  transient hit, so WordPress's own cost is measured, not GuestFlow's), median before and after; the same on 30
  `POST /quote` and on a page without a block. With Query Monitor installed, its « Time » and query count on the same
  page give the server-side figure. Record the medians in the PR.
- [ ] Network panel: `/properties/1`, `/options`, `/resources` answer `Cache-Control: private, max-age=300`; navigate to
  a second lodging page and back → served « (disk cache) »; `/availability` and `/terms` still hit the network.
- [ ] Taken dates (rule 36 of [wordpress-plugin.md](wordpress-plugin.md)): book the dates elsewhere, quote them in the open
  drawer → refused and the calendar reloads its nights.

**Lot 3**
- [ ] Send a booking request, a contact message, buy a gift voucher, book a session: each succeeds; DevTools shows one
  `/booking-requests/challenge` before each send and a fresh one after.
- [ ] Block the Worker (DevTools → Application → block `pow-worker.js`): requests still go, slower.
- [ ] Return pages: a paid stay, a paid voucher, a paid session each confirm through the polling.
- [ ] Session calendar with VoiceOver: the weekday headings are not read.

**Every lot — mobile and motion**
- [ ] iPhone width (375 px, or a real phone): open the drawer, go through both screens, sticky bar and « Payer » button
  readable, no horizontal scroll.
- [ ] macOS « Réduire les animations » on: the session and voucher-card scrolls jump instead of gliding; the amount still
  cross-fades without movement.

### 7.3 Lots — each shippable alone, in order of value over risk

| Lot | Rules | Files | Lines (≈) | Verified by | `versions.d/` fragment |
|---|---|---|---|---|---|
| 1 | 1, 2 (+ 9 if Q4) | booking `view.js`, `class-gf-rest-proxy.php`, `class-gf-language.php`, the two spec rows | +5 / −35, test +60 | stale-quote Vitest, §7.2 lot 1 | `wordpress--fixed--stale-quote.md` « Le montant affiché suit toujours les derniers choix, même quand une réponse arrive en retard. » + `wordpress--removed--unused-proxy-routes.md` « Deux routes internes inutilisées sont retirées. » (minor) |
| 2 | 3, 4 | `class-gf-blocks.php`, `class-gf-rest-proxy.php` | +20 / −2, test +30 | cache-control Vitest, §7.2 lot 2 (the timing figures decide nothing alone: the build is skipped on every block-less page whatever the gain per call) | `wordpress--changed--lazy-runtime-config.md` « Les pages et les appels du connecteur ne préparent plus la configuration quand ils ne l'affichent pas. » (minor) |
| 3 | 5, 6 | `runtime.js`, `voucher-parts.js`, `contact-form.js`, the four block views, `voucher-card.js` | +170 / −370 (net ≈ −200) | proof + helpers Vitests, the 40 existing `wordpress-*` suites, §7.2 lot 3 | `wordpress--changed--shared-helpers.md` « Les formulaires du site partagent une seule preuve anti-robot et les mêmes outils. » (minor) |
| 4 | 7 (if Q2) | booking `view.js`, `runtime.js` | ≈ −20 net (a move) | a `GF.stayAvailability` Vitest with a fake `GF.api` | `wordpress--changed--stay-availability.md` (minor) |
| 5 | 8 (per Q3) | `class-gf-rest-proxy.php`, `class-gf-cache.php`, `class-gf-shortcodes.php` | partial ≈ −150 / full ≈ −250 | route-table Vitest + frozen list, `php -l` (Q4), §7.2 lots 1-3 replayed | `wordpress--changed--proxy-route-table.md` (minor) |

Every lot also adds a `changelog.d/` fragment, runs `npm run verify` through `verify-lock.sh`, and flips its rules'
`> **Pending**` lines.

### 7.4 Deployment

The connector follows its own version line ([wordpress-plugin-self-update.md](wordpress-plugin-self-update.md) rule 1): the
next GuestFlow release publishes `guestflow-booking-<version>.zip` with the versions deduced from the fragments, and the
site installs it through WordPress's updater when the operator clicks. **No lot needs a matching GuestFlow server change**
— rules 1, 3-8 touch only the connector, rule 2 removes connector routes whose upstream endpoints stay, rule 9 is CI.
The order between the app and the connector is therefore free; each lot can be installed on the site whenever its release
is out, and rolled back by reinstalling the previous zip.

## 8. Out of scope

- The control-plane, GuestFlow's server and client (no endpoint, no payload change).
- New features, visual changes, copy changes.
- The site repository's theme and mu-plugins (`solio-site`).
- Races of the other reads of the drawer (month navigation, next-available lookups): not reported, not touched.
- A PHP unit test suite or a PHP toolchain on the Mac.
- Splitting `blocks/booking/view.js` into several files (each file is a request; no build to bundle them).
- Removing the upstream `POST /public/v1/gift-vouchers/check` and `GET /public/v1/terms/:version`.

## 9. Open questions

None open.

### Resolved (2026-12-18, owner)

1. **Q1 — Retry condition of the shared proof (rule 5):** A. One condition for all four tunnels: `CHALLENGE_INVALID` or
   `PROOF_INVALID`, unless `details[0].issue` is `missing`.
2. **Q2 — Lot 4 (G, the drawer's availability state):** dropped. Lot 4 and rule 7 are struck; only what lot 3's
   `GF.poll` and `GF.monthGrid` take out of `view.js` stays.
3. **Q3 — Lot 5 (E, the proxy table):** C. Full rewrite: all 33 routes go through the route table, guarded by the frozen
   route list, its test and the `php -l` step. A handler the table cannot express without changing what it accepts or
   returns stays dedicated (named in the PR).
4. **Q4 — `php -l` step in `ci lite` (rule 9):** A. Yes, shipped with lot 1.
5. **Q5 — Browser cache of the catalogue reads (rule 4):** A. `private, max-age=300` on `/properties`,
   `/properties/{id}`, `/options` and `/resources` only.

Scope approved: lots 1, 2, 3 and 5.
