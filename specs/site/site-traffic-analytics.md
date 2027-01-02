# Website traffic analytics and booking attribution

| Field | Value |
|---|---|
| **Status** | Implemented (code — the §4.0 infrastructure is deployed separately) |
| **Split with** | `guestflow-wordpress`: rules 1-15, 24-28 |
| **Branch** | `feature/site-traffic-analytics` |
| **Created** | 2026-09-28 |
| **Author** | Adrien |
| **Related PR** | [#627](https://github.com/adn-dev-adrien/guestFlow/pull/627) |
| **HTML summary** | `docs/specs/2026-09-28-site-traffic-analytics.html` |

> **Reviewed 2026-11-26 (spec reorganization).** §4 file-map note: public validation/controller moved to `plugins/website-booking/`, attribution script in the WordPress plugin; no rule changed.

---

## 1. Context

`domainesolio.com` has been served by our WordPress (VM 103, `<wp-host>`) since 2026-09-15. It
measures nothing. Checked in production on 2026-09-28:

- no tracker in the rendered pages (no `gtag`, Matomo, Plausible, Umami, Jetpack);
- no statistics plugin in `wp-content/plugins` (only `guestflow-booking`, `ml-slider`, `polylang`,
  `two-factor`) or in the 30 `gf-*` mu-plugins;
- no consent banner. The only cookies are the functional `pll_language` / `gf_lang`;
- no `google-site-verification` meta. Search Console may still be verified by DNS: to confirm;
- no privacy page. The published pages are the lodging pages, `le-domaine`, `autour-de-nous`,
  `contact`, `cgv` and their English twins.

Adrien therefore cannot answer the three questions that drive the site's work:

1. **How many people come, from where, and to which pages?** The SEO/AEO work (`gf-seo-*`, English
   version) and the Instagram launch campaign run blind.
2. **Where do visitors drop out of the booking tunnel?** The drawer (`specs/site/site-booking-drawer.md`)
   has seven steps between "open" and "paid". Nothing tells which one loses people.
3. **Which source brings bookings and revenue?** This question matters most. A GuestFlow reservation
   born of the site only knows `requestOrigin = 'public'`. Whether the guest came from Google,
   Instagram, ChatGPT or a campaign link is lost.

A fourth need came up while discussing the tool: **being told when the site or the booking tunnel
is down.** On 2026-08-20 the tunnel was broken silently after the migration (see the
`wordpress-deploy-topology` notes). The homelab already has a working supervision stack on VM 108:
Prometheus, Grafana, and Alertmanager mailing Gmail through `pve01`'s postfix. None of it probes the
public site.

### Decisions taken in chat (2026-09-28)

| Decision | Choice | Why |
|---|---|---|
| Audience tool | **Umami, self-hosted** on the Proxmox | Cookieless, so no consent banner, and every visitor is counted. A GA4 banner loses 30–50 % of visitors on a site this small. Data stays home. Raw events sit in Postgres, so any missing report can be written in SQL. Rejected: GA4 (banner, data at Google), Matomo (heavier; funnels are a paid add-on), Plausible Cloud (paid, same data as Umami). |
| Scope | **Audience + booking funnel + GuestFlow attribution** | The GuestFlow layer is the only one that answers question 3 in euros. |
| Uptime alerts | **The existing Prometheus stack** (`blackbox_exporter` + rules), not Uptime Kuma | Alertmanager already mails Adrien and Grafana already has the dashboards. A second alerting tool would duplicate both and need its own upkeep. |
| Search keywords | **Google Search Console + Bing Webmaster Tools** | No audience tool has search queries, GA4 included. |

## 2. Goal

Adrien can see the visitors, their sources and pages, and the drop-off point in the booking tunnel.
He can see **which sources turn into GuestFlow reservations and revenue**. He is mailed when the
site or the booking tunnel stops answering. No visitor is asked for consent, because nothing
measured requires it.

## 3. Functional rules

### C. Booking attribution in GuestFlow
16. The server derives a **channel** from the validated record (pure function, unit-tested). The first
    matching rule wins:
    - (a) any `utm*` present → `campaign`, labelled by `utmCampaign` (fallback `utmSource`);
    - (b) referrer is a known AI assistant (`chatgpt.com`, `chat.openai.com`, `perplexity.ai`,
       `claude.ai`, `gemini.google.com`, `copilot.microsoft.com`) → `ai`;
    - (c) referrer is a known search engine (Google, Bing, DuckDuckGo, Qwant, Ecosia, Yahoo, any
       country TLD) → `search`;
    - (d) referrer is a known social network (`instagram.com`, `l.instagram.com`, `facebook.com`,
       `m.facebook.com`, `l.facebook.com`, `pinterest.*`, `linkedin.com`, `t.co`, `x.com`,
       `tiktok.com`, `youtube.com`) → `social`;
    - (e) any other external referrer → `referral`, labelled by its host;
    - (f) no referrer and no UTM → `direct`;
    - (g) no attribution sent at all (older plugin, blocked storage) → `NULL`, shown as "Inconnue".

    The label is normalized for display: `instagram` → "Instagram", `google` → "Google", etc.
17. The channel, label and raw record are stored on the devis row in the `persist` transaction of
    `publicBookingRequestController.create`. They **travel to the reservation on conversion**
    (`carryOverColumns` in `devisModel.js`, as `requestOrigin` does). A source that disappears at
    conversion would erase the site's share exactly when the booking becomes real.
18. Attribution is **read-only** in the back-office. It records how the guest arrived, not an
    operator setting. Reservations created by hand or imported by iCal have none.

### D. Back-office views
19. The reservation page, which also opens a devis, shows an **"Origine"** chip next to the existing
    "Site internet" badge. The devis list shows the same chip on the rows that carry the badge when the record has a channel: channel label + detail, e.g.
    "Réseaux sociaux · Instagram", "Campagne · lancement-2026", "Recherche · Google",
    "Assistant IA · ChatGPT", "Accès direct". A tooltip lists the raw fields (landing page, UTM).
    A public request without attribution shows "Origine inconnue".
20. The devis list's "Origine" filter (`specs/reservations/admin-public-request-visibility.md`) is unchanged.
    Filtering by channel is out of scope.

21. The Finance page gains a **"Canaux de réservation"** card for the selected period (same period
    selector and the same "sur la période / depuis le début de l'exercice" tabs as the per-lodging
    chart). It has one row per channel:
    - each platform (`Airbnb`, `Booking`, `Gîtes de France`…), by `platform`;
    - the website, **split by attribution channel** (`Site · Recherche`, `Site · Réseaux sociaux`,
      `Site · Campagne`, `Site · Assistant IA`, `Site · Autre site`, `Site · Accès direct`,
      `Site · Inconnue`);
    - `Direct (saisie)` for direct reservations not born of the site. "Direct" is decided by
      `isDirectChannel(platform)` (`utils/platformNameFormat.js`): most direct bookings carry
      `lodgify`, never test `platform === 'direct'`.

    A reservation with `requestOrigin = 'public'` always lands in a website row, whatever its
    `platform`. Revenue is attributed by the same attribution date as the rest of the page.

    Columns: reservations, nights, revenue. The website rows add site requests and conversion rate
    (requests converted / requests created in the window, same source). The card has three blocks:
    the website rows with their subtotal, then the platforms and manual direct, then the total. Rows
    are sorted by revenue, descending, within each block.
22. **Revenue in that card uses exactly the definition of the per-lodging revenue chart**
    (`financeModel` `revenueByProperty` / `yearToDateByProperty`). The card's total equals that
    chart's total for the same period. This is an invariant with a unit test: two revenue figures
    that disagree on the same screen are a bug.
23. All grouping, labelling, sorting and rate computation happen on the server. The client renders
    the rows it receives.

## 4. Architecture

### 4.0 Infrastructure (outside this repository, recorded in `~/.claude/notes/migration-proxmox/`)

| Where | What | T/C | Responsibility |
|---|---|---|---|
| Proxmox `pve01` | LXC `stats` | C | Umami + PostgreSQL, native, systemd. Fleet integration per rule 1 |
| LXC `stats` | `/etc/cron.daily/umami-retention` | C | Deletes events older than 25 months (rule 7) |
| LXC 101 `edge` | `Caddyfile` | T | `handle_path /_s/*` on the `domainesolio.com` block → Umami; `stats.maison.adn-dev.fr` internal block |
| LXC 101 `edge` | `101.fw` | T | Egress rule to the `stats` LXC |
| LXC 109 `intra` | internal names | T | `stats.maison.adn-dev.fr` |
| VM 108 | `blackbox_exporter`, `prometheus.yml`, `rules/adn-rules.yml` | C/T | Probes and alerts, rules 25–27 |

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/reservations/utils/` | `server/src/shared/attributionChannel.js` | C | Pure: `classifyAttribution(record) → { channel, label }` per rule 16, plus the channel display labels |
| `server/src/domains/reservations/utils/` | `server/src/plugins/website-booking/publicInputValidation.js` | T | `validateAttribution(raw)`: known keys, strings, 200-char caps, hostname/path shape. Returns a clean record or `null`, never throws (rule 15) |
| `server/src/domains/payments/controllers/public/` | `server/src/plugins/website-booking/controllers/publicBookingRequestController.js` | T | `create()` validates, classifies and writes the attribution in the `persist` transaction (rule 17) |
| `server/src/domains/devis/models/` | `server/src/domains/devis/models/devisModel.js`, `server/src/domains/devis/models/devisConversionModel.js` | T | `carryOverColumns` copies the attribution columns on conversion. The devis detail payload exposes them |
| `server/src/domains/reservations/models/` | `server/src/domains/reservations/models/reservationsModel.js` | T | The reservation detail payload exposes the attribution columns and the ready-to-render `originLabel` / `originDetail` |
| `server/src/domains/reservations/utils/` | `server/src/shared/attributionChannel.js` | — | Also `bookingChannelOf` (a reservation's row in the card, rule 21) and `platformDisplayName` (« GitesDeFrance » → « Gîtes de France ») |
| `server/src/domains/finance/models/` | `server/src/domains/finance/models/financeModel.js` | T | `revenueByChannel` / `yearToDateByChannel`: accumulated in the same loops and with the same per-row figures as `revenueByProperty`, grouped per rule 21, and shaped into `{ site: { rows, subtotal }, others, total }` |
| `server/src/domains/finance/controllers/` | `server/src/domains/finance/controllers/financeController.js` | T | Passes the channel breakdown through `/api/finance/summary` |
| `server/src/domains/finance/routes/` | `server/src/domains/finance/routes/finance.js` | — | Unchanged; the payload grows |
| `server/src/database.js` | `server/src/database.js` | T | Idempotent migration, §5 |
| `server/src/schema.sql` | `server/src/schema.sql` | T | Baseline columns for fresh databases |

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/components/` | `client/src/components/OriginBadge.jsx` | C | Renders `originLabel` / `originDetail` + tooltip of raw fields. Generic: used by the reservation page (devis and reservation) and the devis list |
| `client/src/components/` | ~~`client/src/components/ChannelBreakdownCard.jsx`~~ | C | Renders the "Canaux de réservation" rows. It is a table from `sm` up and stacked cards on `xs` |
| `client/src/pages/` | `client/src/pages/ReservationPage.jsx` | T | Shows `OriginBadge` next to the "Site internet" badge |
| `client/src/pages/` | `client/src/pages/DevisPage.jsx` | T | Same chip on the list rows badged "Site internet" (the list payload carries `originLabel`) |
| `client/src/pages/` | `client/src/pages/FinancePage.jsx` | T | Adds `ChannelBreakdownCard` under the per-lodging chart, fed by the summary payload |

| Category | Components | Notes |
|---|---|---|
| **Consumed** | `TableCard`, `EmptyState`, `PageTabs`, existing `LanguageBadge` placement | |
| **Created (generic)** | `OriginBadge` | Chip + tooltip for a labelled origin. Reused on two pages now |
| **Specific** | `ChannelBreakdownCard` | Bound to the finance payload shape. It is kept feature-local because one page uses it |

### 4.3 WordPress (`integrations/wordpress/`)

| Where | File | T/C | Responsibility |
|---|---|---|---|

### 4.4 API contract

| Method | Endpoint | Change |
|---|---|---|
| POST | `/public/v1/booking-requests` | Optional `attribution: { referrer?, utmSource?, utmMedium?, utmCampaign?, utmContent?, utmTerm?, landingPath?, firstSeenAt? }`. It is additive and backward-compatible: older plugins send nothing, and the response is unchanged |
| GET | `/api/reservations/:id`, `/api/devis/:id`, `/api/devis` (list rows) | Adds `attributionChannel`, `attributionLabel`, `attribution` (raw object), `originLabel`, `originDetail` |
| GET | `/api/finance/summary` | Adds `revenueByChannel`, `yearToDateByChannel`, each `{ site: { rows, subtotal }, others, total }`. A row is `{ key, group: 'platform'\|'site'\|'direct', channel, label, reservations, nights, revenue, revenueHt }`. Site rows and the site subtotal add `requests`, `converted` and `conversionRate` (a percentage with one decimal, `null` when there are no requests) |

## 5. Data model

See the other half.

## 6. UI / UX

See the other half.

## 7. Test plan

See the other half.

## 8. Out of scope

See the other half.

## 9. Open questions

See the other half.
