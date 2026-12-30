# Finer website measurement: gift voucher funnel, booking drop-outs, contact intent, reading

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/site-analytics-finer-measurement` |
| **Created** | 2026-12-06 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Extends** | `specs/site/site-traffic-analytics.md` (its rules keep their numbers; this spec adds events, it changes none) |

---

## 1. Context

The traffic report of 2026-12-06 (`solio-site/rapports/audience-2026-11-01-au-12-06.html`, Umami +
Search Console + GuestFlow, 1 November → 6 December) answered "where from" and "which pages", but
stopped short on the questions that decide what to change:

1. **The gift voucher funnel is blind.** A Meta ad sent 99 visits to « Offrir un bon cadeau » in four
   days. Umami shows that 76 left after one page and that 23 kept browsing. It cannot show whether
   anyone picked an amount, typed their details or reached the payment. GuestFlow shows the outcome
   (no voucher sold online), not where the visitors stopped. The ad cannot be judged.
2. **The booking drawer says where visitors stop, not why.** 21 visits saw a price, 10 reached the
   contact step, 1 sent the request. We do not know which field they left on, nor which periods they
   asked for. 9 visits hit unavailable dates at La Granja, all with no date attached.
3. **Contact intent is invisible.** Visitors who hesitate go to the Contact page (2 of the 10 who
   reached the contact step went there). The page has no form: « Appeler », « Écrire » and
   « Itinéraire » are links, and Umami does not count link clicks.
4. **Single-page visits have no duration.** Umami measures time on a page only when a second page
   follows. 77 % of the ad's visitors and 46 % of the home page's visitors leave after one page, so
   "did they read it?" has no answer.
5. **Robots are filtered after the fact.** 4 sessions in 10 since 1 November were robots, many of them
   headless Chrome driven by a program. Every analysis rebuilds the same filter by hand.
6. **Each report is rebuilt from scratch**, so two months cannot be compared with certainty.

Two Lodgify addresses still indexed by Google answered 404 to real visitors. They were redirected on
2026-12-06 (solio-site PR #17, deployed and checked online). They are recorded here because this
report found them (rule 1).

### Decisions taken in chat (2026-12-06)

- Measure **all four**: the gift voucher funnel, booking drop-outs, contact clicks with 404s, and reading.
- **No attribution on gift voucher orders in GuestFlow**: the funnel stays in Umami, unlinked to the sale.
  No GuestFlow screen and no server code change.
- **Filter robots at collection** (programme-driven browsers). The household's phones are **not** excluded
  at the source; the analysis keeps flagging them.
- **A versioned report script** that rebuilds the graphical report with the same filter.

---

## 2. Goal

Every visit that matters for a sale leaves enough trace to answer: how far did it get, where did it
stop, and was it a person? This holds for a stay booking, a voucher purchase and a contact attempt,
and it stays within the consent-exempt audience measurement of `site-traffic-analytics` (rule 6
there: no cookie, no identifier, no personal data, no price).

---

## 3. Functional rules

### A. Redirections found by the report

1. `gf-seo-redirects.php` sends `/fr/domaine-solio---gite-confort-nature-anes-et-chevres` to
   `/la-granja/` and `/fr/aventura-lodge---campez-confort-en-pleine-nature` to `/estiva/` (301, `utm_*`
   kept), like the other former Lodgify addresses.

> **Sans test** — WordPress mu-plugin in the private `solio-site` repository; shipped by solio-site PR #17 on 2026-12-06 and checked online with `curl` (301 + target + `utm_source` kept).

### B. What every new event may carry

2. New events follow `site-traffic-analytics` rule 6. They carry **no** name, e-mail, phone, message,
   reservation or order number, voucher code or price, and **never the value of a field**. The only
   new properties allowed are:

   | Property | Values |
   |---|---|
   | `month` | arrival month `YYYY-MM` |
   | `lead` | days from today to arrival, bucketed: `0-7`, `8-30`, `31-90`, `91+` |
   | `step` | the furthest funnel step reached (lists in rules 6 and 10) |
   | `field` | the stable **key** of the last field the visitor focused (`firstName`, `lastName`, `email`, `phone`, `message`, `terms`, `insurance`, `amount`, `recipient`, `sender`, `none`) |
   | `campaign` | the voucher campaign slug, as in `#campagne=<slug>` |
   | `kind` | the campaign kind (`amount` or `resource`) |
   | `type` | the contact link type (rule 15) |
   | `path` | the requested path of a 404, without its query string, cut at 200 characters |

> Covered by `site-analytics-finer-measurement.unit.test.js` (rule 2): `leadBucket` and `monthOf` return only the listed shapes, and `fieldKey` maps any element to the closed list.

3. **Measurement never stands in the way.** Every new emitter and listener is wrapped in `try/catch`.
   If Umami is blocked or down, the funnels behave exactly as today.

> **Sans test** — browser code with no harness; checked on the live site with `/_s/` blocked (§7).

### C. Booking funnel, finer (GuestFlow Booking plugin + Solio drawer)

4. `booking-quote` and `booking-unavailable` add `month` and `lead`, both computed from the requested
   arrival date and the visitor's local date. `booking-unavailable` keeps its `reason`.

> Covered by `site-analytics-finer-measurement.unit.test.js` (rule 4): `leadBucket` at each boundary (0, 7, 8, 30, 31, 90, 91) and across a month and a year end; `monthOf` on ISO dates.

5. The Solio drawer (`gf-seo-reservation.php`) remembers, for the current opening, the furthest step
   reached and the key of the last field focused inside the drawer. It reads the step from the
   engine's own `guestflow:booking` events and the field from `focusin`, completed by `click` on a
   `[data-gf-field]` element (Safari gives no focus to a tapped checkbox or button), never from a value.

> **Sans test** — site mu-plugin browser code in the private `solio-site` repository; its node source tests check that the listener reads `focusin` and never `.value` (solio-site `tests/analytics-finer.test.js`).

6. **`booking-abandon`** fires **once per opening** when the drawer closes (close button, background,
   Escape, back) or the page is left (`pagehide`), if the visitor reached at least `booking-dates` and
   no `booking-requested` followed. Properties: `lodging`, `step` (`dates` | `quote` | `unavailable`
   | `step2`), `field` (rule 2, `none` if no field was focused). Re-opening the drawer starts a new
   opening. The engine emits a step once per set of dates, so the drawer keeps the furthest step reached
   since the last date choice and replays it when it is reopened on the same dates (and `step2` when it
   reopens on the contact screen).

> Covered by `site-analytics-finer-measurement.unit.test.js` (rule 6): the pure `abandonState` reducer (open → dates → quote → step2 → close fires once; a request cancels it; reopen resets; close before dates fires nothing). The drawer's wiring of that reducer is checked on the live site (§7).

7. An abandon on `pagehide` must still reach Umami. The Umami tracker sends with `keepalive`. If the
   live check (§7) shows it does not, the drawer sends the event on `visibilitychange` to `hidden`
   instead. That event fires earlier and is just as reliable on mobile.

> **Sans test** — delivery depends on the browser and the Umami tracker; checked on the live site by leaving the page with the drawer at step 2 and reading the request to `/_s/api/send` (§7).

### D. Gift voucher funnel (GuestFlow Booking plugin, `blocks/gift-voucher/view.js`)

8. The voucher block calls `GF.track` (same channel as the booking engine, `site-traffic-analytics`
   rule 9) at the steps below. Each fires **once per campaign opened**, except `voucher-refused` and
   `voucher-error`, which fire on each failed attempt. `voucher-paid` and `voucher-expired` fire only on
   the visit that comes back from the payment page, once: the return page is also the link mailed with
   the receipt, and opening it again counts nothing. The campaign slug alone is kept in `sessionStorage`
   across the payment page for that purpose, then removed.

   | Event | When | Properties |
   |---|---|---|
   | `voucher-open` | A campaign form is shown | `campaign`, `kind`, `trigger` (`hash` \| `choose` \| `switch` \| `single`) |
   | `voucher-ready` | The first valid price recap is displayed | `campaign`, `kind` |
   | `voucher-details` | First focus in the buyer or recipient fields | `campaign`, `field` |
   | `voucher-refused` | Client-side refusal on « Payer » | `campaign`, `reason` (`amount` \| `fields` \| `terms`) |
   | `voucher-error` | The order or payment call fails | `campaign`, `reason` (`too-many` \| `terms-outdated` \| `server`) |
   | `voucher-pay` | Redirect to the payment page | `campaign`, `kind` |
   | `voucher-paid` | Return page shows a paid order | `campaign` |
   | `voucher-expired` | Return page: payment link expired | `campaign` |

> **Sans test** — plugin browser code with no harness; checked on the live site by walking one campaign to the payment page and reading the requests to `/_s/api/send` (§7).

9. `trigger` tells how the visitor reached the form. `hash` is an address carrying `#campagne=`, the
   case for ads, printed cards and the popup. `choose` is a click in the chooser, `switch` a click in
   the campaign switcher. `single` means the page offers one campaign and opens it directly.

> **Sans test** — plugin browser code; checked on the live site with each of the four entries (§7).

10. **`voucher-abandon`** fires once per campaign opened when the page is left after `voucher-open`
    without `voucher-pay`. Properties: `campaign`, `step` (`open` | `ready` | `details`), `field`
    (rule 2). It uses the same reducer as rule 6. Switching to another campaign leaves the previous one:
    its abandon is reported at the switch.

> Covered by `site-analytics-finer-measurement.unit.test.js` (rule 10): the reducer with the voucher steps (open → ready → details → leave fires once; pay cancels it; switching campaign starts a new count). `wordpress-gift-voucher-funnel-handler.unit.test.js` (rule 10): the amount `touched` is declared once and the funnel handler `onFunnelTouch` is wired on `focusin` and on click.

11. The Christmas gift popup (`gf-gift-popup.php`) reports `voucher-popup` with `action`
    (`shown` | `shop` | `close`), once per action and page view. It is the entry that precedes a
    `voucher-open` with `trigger: hash`.

> **Sans test** — site mu-plugin browser code in `solio-site`; its node source tests check the three actions are emitted inside `try/catch` (solio-site `tests/analytics-finer.test.js`).

### E. Contact intent and missing pages (`gf-analytics.php`)

12. One delegated `click` listener on `document` reports **`contact-click`** with `type` for every
    link the visitor follows to reach us or come:

    | `type` | Link |
    |---|---|
    | `phone` | `tel:` |
    | `email` | `mailto:` |
    | `route` | an itinerary link (Google Maps `dir`, Apple Maps `daddr`) |
    | `map` | another Google or Apple Maps link |
    | `whatsapp` | `wa.me`, `api.whatsapp.com` |
    | `social` | Facebook, Instagram |
    | `platform` | Airbnb, Booking.com, Gîtes de France, Abritel |

    Other links report nothing. The page is already on the Umami event, so it is not repeated.

> **Sans test** — in this repository; proven in the private `solio-site` repository by `tests/analytics-finer.test.js` (rule 12): `contactTypeOf(href)` is a pure function in its own file (`mu-plugins/gf-analytics-parts.js`), tested on every row and on links that must return nothing.

13. A WordPress 404 reports **`page-404`** with `path` (rule 2). Broken links are then counted
    directly, instead of being guessed from page views of unknown addresses. The path is JSON-encoded
    with `<`, `>`, `&` and quotes escaped. The event is sent while the page parses, before the deferred
    tracker is there, so the relay retries every 1.5 s, up to 8 times.

> **Sans test** — server-side `is_404()` in a mu-plugin of `solio-site`; checked online by requesting a missing address (§7).

### F. Reading

14. **`page-read`** fires once per page view after **30 seconds of the page being visible**. Hidden
    time, such as another tab or a locked phone, does not count. **`page-scroll`** fires once per
    page view when the visitor has scrolled through **75 %** of the page height. Neither carries a
    property. A page shorter than the screen never fires `page-scroll`.

> **Sans test** — in this repository; proven in the private `solio-site` repository by `tests/analytics-finer.test.js` (rule 14): `visibleTimer` (pure, fed with visibility changes and a clock) reaches 30 s only on visible time, and `scrollReached` returns false for a page shorter than the viewport.

### G. Robots at collection

15. The tracker drops every event, page views included, from a browser driven by a program
    (`navigator.webdriver === true`) through Umami's `data-before-send` hook. This removes the
    headless farms that make up most robot sessions. It also removes our own Playwright checks, which
    is wanted. Robots that hide the flag are still removed by the report script (rule 17).

> **Sans test** — browser flag read by the Umami hook; checked by loading the site in Playwright and seeing no request to `/_s/api/send` (§7).

16. The household's phones are **not** excluded at the source (decision of 2026-12-06). The report
    flags them as "interne probable" (rule 17).

> **Sans test** — a decision not to build something.

### G bis. Tokens out of the statistics

20. The before-send hook of rule 15 also removes the `gf_voucher` and `gf_token` parameters from the
    `url` and `referrer` it sends, and keeps every other parameter and the fragment. The voucher return
    link carries the order number and its access token, and Umami would otherwise store them with each
    page view.

> **Sans test** — in this repository; proven in the private `solio-site` repository by `tests/analytics-finer.test.js` (rule 20), which runs the hook extracted from the page script and the pure `withoutVoucherToken`.

### H. Report script (`solio-site/scripts/audience-report/`)

17. One command, `python3 scripts/audience-report/report.py --from YYYY-MM-DD [--to YYYY-MM-DD]`,
    builds the graphical report as a self-contained HTML file in `rapports/`. It:
    - exports Umami read-only, every query inside `BEGIN TRANSACTION READ ONLY` (a psql `--set` would
      only be a client variable), through the Proxmox host. The host,
      container and website id are read from the environment, with today's values as defaults. The
      script never writes to Umami;
    - classifies each session `humain` / `robot` / `interne` / `interne probable` with the filter of the
      2026-12-06 report (LAN, our own test visits — referrer `127.0.0.1` or a `t=` query —, datacentre
      countries, robot screens, Meta preview datacentres, Linux with Firefox, any 5 consecutive pages within
      90 s, single-page foreign `en-US` visits with no source, household iPhone with no source)
      and prints the counts of each class;
    - computes the same figures and charts as the 2026-12-06 report, plus the funnels of rules 6, 8 and 10
      and the counts of rules 12-14 once they exist;
    - takes Search Console figures and GuestFlow outcomes as optional JSON inputs (`--gsc`, `--guestflow`).
      It does not call either service itself.

> **Sans test** — in this repository; proven in the private `solio-site` repository by `tests/test_audience_report.py` (rule 17): the classifier runs on a fixture of anonymised sessions, one per class and per filter line, and the channel grouping runs on referrer/UTM fixtures (paid Meta, organic Facebook, Instagram, ChatGPT, Google, direct).

18. The classification is one function in one file, used by every report. A filter change is a code
    change with its test, so two monthly reports compare like with like.

> **Sans test** — in this repository; proven in the private `solio-site` repository by `tests/test_audience_report.py` (rule 18): the fixture's expected counts pin the filter.

### I. Ads naming (no code)

19. Meta ads carry the URL parameters `utm_source={{site_source_name}}&utm_medium=paid&utm_campaign={{campaign.name}}&utm_content={{ad.name}}`,
    so the report reads campaign and ad names instead of numeric ids. This is set in Meta Ads Manager,
    not on the site.

> **Sans test** — a setting in Meta Ads Manager, outside every repository.

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

No change. The voucher funnel stays in Umami (decision of 2026-12-06), so GuestFlow stores nothing new.

| Layer | File | New / Touched | Responsibility |
|---|---|---|---|
| tests | `server/src/tests/site-analytics-finer-measurement.unit.test.js` | New | Pure helpers of the plugin (rules 2, 4, 6, 10), loaded with `require`. |

### 4.2 Client side (`client/src/`)

No change.

### 4.3 WordPress

| Repository | File | New / Touched | Responsibility |
|---|---|---|---|
| guestFlow | `integrations/wordpress/guestflow-booking/assets/funnel-parts.js` | New | Pure helpers `monthOf`, `leadBucket`, `fieldKey`, `abandonState` (UMD: `GF.funnel` in the browser, `module.exports` in node). Enqueued with `integrations/wordpress/guestflow-booking/assets/runtime.js`. |
| guestFlow | `…/blocks/booking/view.js` | T | `month` and `lead` on `booking-quote` / `booking-unavailable` (rule 4). |
| guestFlow | `…/blocks/gift-voucher/view.js` | T | Voucher events and abandon (rules 8-10). |
| guestFlow | `…/guestflow-booking.php`, `integrations/wordpress/guestflow-booking/readme.txt` | T | Version Y bump, enqueue `integrations/wordpress/guestflow-booking/assets/funnel-parts.js`, changelog. |
| solio-site | `mu-plugins/gf-seo-redirects.php` | T | Rule 1 (done, PR #17). |
| solio-site | `mu-plugins/gf-seo-reservation.php` | T | Drawer abandon (rules 5-7), using `GFBooking.funnel` when present. |
| solio-site | `mu-plugins/gf-gift-popup.php` | T | `voucher-popup` (rule 11). |
| solio-site | `mu-plugins/gf-analytics.php` | T | `data-before-send` robot hook (rule 15), contact clicks (rule 12), `page-404` (rule 13), reading (rule 14). |
| solio-site | `mu-plugins/gf-analytics-parts.js` | New | Pure `contactTypeOf`, `visibleTimer`, `scrollReached` (UMD), inlined into the page by `gf-analytics.php` (`file_get_contents(__DIR__ …)`), so it deploys with the mu-plugins. |
| solio-site | `scripts/audience-report/report.py` (+ `classify.py`, template) | New | Rules 17-18. |
| solio-site | `tests/analytics-finer.test.js`, `tests/test_audience_report.py` | New | Rules 5, 11, 12, 14 (node) and 17, 18 (`python3 -m unittest`). |

### 4.4 API contract

No change to GuestFlow's API. Umami receives new event names and properties (rules 2-15) through its
existing `/_s/api/send`.

### 4.5 Delivery

- The plugin part ships with the **next GuestFlow release**. That is Adrien's decision, and WordPress
  installs it through the plugin's self-update. Until then the site emits rules 5-7 (drawer), 11-15
  without `month`/`lead`, and no voucher funnel.
- The solio-site part ships through a controlled deploy script (diff against the container first, one
  backup per file, `php -l` in `wp_app`). Merging is not deploying.
- `site-traffic-analytics` rule 10's table points here for the new events (one-line note there, no
  renumbering).

---

## 5. Data model

No GuestFlow schema change. Umami's `event_data` gains the properties of rule 2.

---

## 6. UI / UX

Nothing visible changes for visitors or the operator. The new events are read in Umami
(`stats.maison.adn-dev.fr`) and in the reports of rule 17. Adrien can add a "Bons cadeaux" funnel
report in Umami (`voucher-open` → `voucher-ready` → `voucher-details` → `voucher-pay` → `voucher-paid`)
next to « Tunnel de réservation ».

---

## 7. Test plan

### Unit tests

- guestFlow `server/src/tests/site-analytics-finer-measurement.unit.test.js` — rules 2, 4, 6, 10 (20 cases).
- guestFlow `server/src/tests/wordpress-connector/wordpress-gift-voucher-funnel-handler.unit.test.js` — rule 10 (2 cases).
- solio-site `tests/analytics-finer.test.js` — rules 2, 5, 6, 11-15, 20 (18 cases).
- solio-site `tests/test_audience_report.py` — rules 17, 18 (11 cases, `python3 -m unittest`, Python 3.9 and later).

### Manual verification on the live site (after the deploy, and after the release for the plugin part)

Playwright no longer reaches Umami (rule 15). Each check therefore stubs `window.umami.track` in the
page before acting, then reads the recorded calls. One check with a normal browser (Safari, phone)
confirms the real requests to `/_s/api/send`.

1. Mobile 390 px: open La Granja's drawer, pick taken dates → `booking-unavailable` with `month`, `lead`; pick free dates → `booking-quote` with both; reach step 2, focus « E-mail », close → one `booking-abandon` `{step: step2, field: email}`; reopen and close before dates → nothing.
2. Step 2 then leave the page (back gesture) → `booking-abandon` reaches `/_s/api/send` (rule 7).
3. `/offrir-un-bon-cadeau/#campagne=bain-nordique` → `voucher-open {trigger: hash}`, then `voucher-ready`, `voucher-details`, a refused « Payer » → `voucher-refused`, then up to the payment page → `voucher-pay`; leaving earlier → `voucher-abandon`.
4. Contact page: tap Appeler, Écrire, Itinéraire → three `contact-click` with the right `type`.
5. `/une-adresse-qui-nexiste-pas/` → `page-404 {path}`.
6. Stay 30 s on the home page without scrolling → `page-read` only; scroll to the bottom → `page-scroll`.
7. Block `/_s/` → the drawer and the voucher form still work to the payment page (rule 3).
8. Read the recorded payloads: no field value, no price, no name (rule 2).

---

## 8. Out of scope

- Attribution on gift voucher orders in GuestFlow, and any GuestFlow screen (decision of 2026-12-06).
- Excluding the household's devices at the source (rule 16).
- Consent banner, cookies, persistent identifiers, Meta pixel or conversions API, heatmaps, session replay.
- Measuring the legacy `gf-booking.php` widget.
- Calling the Search Console API from the script (rule 17 takes a JSON input).

---

## 9. Open questions

None. The four arbitrations were answered on 2026-12-06 (§1 « Decisions taken in chat »).
