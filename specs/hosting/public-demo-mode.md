# Public demo mode

| Field | Value |
|---|---|
| **Status** | Implemented (approved 2026-09-28, amended 2027-01-01: see §9) |
| **Branch** | `feature/public-demo-mode` |
| **Created** | 2026-09-28 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

---

## 1. Context

Nothing lets a prospect try GuestFlow. The only realistic data is a copy of production, which holds real guests and can
never be shown, and an instance with a published password must not be able to send an e-mail, call a provider or be taken
over. The screenshots of the marketing site need the same thing: a complete, fictional, reproducible instance.

A new database is neutral (`specs/plugins/plugins-phase-p-productisation.md` rules 12-17), so the demo needs no replacement
of seeded texts: it only needs data, and limits.

## 2. Goal

A prospect signs in to a demo filled with fictional stays and really uses the product; nothing they do leaves the machine
or outlives the next reset.

## 3. Functional rules

### 3.A Demo mode (`GUESTFLOW_DEMO=1`)

1. The mode is on only when `GUESTFLOW_DEMO` is exactly `1`, in the environment of the process: set in `.env.local` alone, the server
   refuses to start. Off, nothing in this spec changes any behaviour.
2. A server in demo mode refuses to start on a database that does not hold the demo account (rule 12), and says why. The
   variable set by mistake on a real instance therefore stops the boot instead of silently keeping its e-mails.
3. Outbound connections of the process (`fetch`, `http`, `https`, `net`, `tls`, whatever library opens them) to anything but the
   loopback are refused from the first line of the boot. The firewall of the machine is the second barrier, outside this repository.
4. No e-mail is sent, whatever the SMTP or platform-mail configuration. The send runs to its end and the history shows it with
   the channel « Simulé ».
5. Only the scheduled jobs that stay inside the machine run: the e-mail history purge and the VAT rate mirror. No plugin job runs.
6. Answer `403 { error: 'Désactivé dans la démo', code: 'demo_blocked' }`:
   - every write under `/api/auth` except the login and the logout; every write under `/api/users`, `/api/plugins`,
     `/api/system`, `/api/push`, and the support access;
   - every `multipart/form-data` request, whatever its path, and every other file upload (a write whose body is not JSON);
   - every write whose body exceeds 32 KB;
   - the SMTP test and detection; creating, changing or synchronising an iCal source or the sources of a listing;
   - the settings of every plugin, and every route a plugin declares as handing out a secret. The plugins with an outside connection are
     not installed (rule 17) and nobody can install one: their routes answer 404.
7. A save of Paramètres that also carries the SMTP group keeps the stored sending server, and saves the rest; one that carries nothing else is refused. (The weather key is a
   plugin setting, refused by rule 6.)
8. `/public/**` and `/connector/**` answer 404.
9. Every response carries `X-Robots-Tag: noindex, nofollow`.
10. Everything else is writable. The data is shared by all visitors until the next reset.
11. Wrong passwords are limited per address as in production, but not per account: the password is public, and a per-account limit would let
    one visitor lock out the others. One address gets 1000 requests per 15 minutes (`API_RATELIMIT_MAX` overrides it). Behind a proxy,
    `TRUST_PROXY_HOPS` must be set, or all visitors count as one address.

### 3.B Fictional data (`server/scripts/seed-demo.js`)

12. The script builds a whole database from nothing and creates the demo account (`demo@example.com`, administrator, never asked to
    change its password). The rest is created through the real API of a server started in demo mode: prices come from the
    pricing engine and availability from the real overlap check. What the API refuses is reported and skipped, never forced.
13. It only ever replaces a demo database: the target comes from `--db` (default `server/demo-data/guestflow-demo.db`), never from `DB_PATH`, and an
    existing file that does not hold the demo account is refused, untouched.
14. The plan is deterministic for a given `(seed, today)`, and dated relative to `today`: 12 months back, 6 months ahead.
    Whatever the day, one stay leaves, one arrives and one is under way. Every bath sold has its hour.
15. Everything is fictional: « Le Hameau des Sources », 4 lodgings, one hourly bath, options, two seasons, about 140 stays on the direct
    channel and four platforms, payments, cancellations, quotes. E-mails only at `example.com`, phones only in the range
    reserved for fiction (`01 99 00 xx xx`).
16. Stays never overlap on a lodging.
17. The plugins that work without any outside service are installed and active when the instance ships them: `sas`, `linen`, `hourly-resources`,
    `accounting-export`, `stay-invoices`, `gift-vouchers`, `promo-codes`. The others are not installed, and a missing one is skipped (no bath without `hourly-resources`); `tariff-recipes` in particular ships
    the real tariffs of a real establishment.
18. Photos are not in this repository: `--photos <dir>` attaches those of a folder. The demo's uploads and generated secrets live in
    `<database>.data/`, never in `server/uploads` or `server/.env.local`, unless `GUESTFLOW_UPLOADS_DIR` / `GUESTFLOW_LOCAL_ENV` say
    otherwise; the server and the seed resolve them alike.
19. The seed exits with an error when fewer than 90 % of the planned stays could be created: a demo that is nearly empty is a failure.

### 3.C Screens

20. The login page of a demo shows the demo e-mail and password, already filled in.
21. Once signed in, a permanent band says « Démo : données fictives, remises à zéro chaque nuit. ».
22. A refused action shows « Désactivé dans la démo » through the error display the page already has.
    > **Sans test** — no code of its own: the server sentence is checked by the test of rule 6, the display is the pages' own.
23. What would only lead to a refusal is not offered: « Mot de passe oublié ? » on the login page and the two-step verification
    suggestion of the home.

**Edge cases:**
- The database is reset while someone uses the demo → their session is gone, the login page comes back with the credentials.
- A visitor deletes everything → the next reset restores it.

---

## 4. Architecture

`docs/architecture/model.mjs` needs no change: its globs already map every new file.

### 4.1 Server side

| File | T/C | Responsibility in this change |
|---|---|---|
| `server/src/shared/demoMode.js` | C | `isDemo`, the demo credentials, where the demo keeps its files, the outbound guard (on `net.Socket.prototype.connect`) |
| `server/src/shared/demoDataset.js` | C | Pure, deterministic plan of the fictional data; the 90 % threshold |
| `server/src/middleware/demoGuard.js` | C | Refused families, uploads, public trees, SMTP group (rules 6-8) |
| `server/src/index.js` | T | Guard and boot refusal before the bootstrap, `noindex` header, guard mounted before every router, no plugin job or registry poll |
| `server/src/scheduledTasks.js` | T | The two local jobs only |
| `server/scripts/seed-demo.js` | C | Builds the demo database: account and plugins written directly, everything else through the API |
| `server/src/domains/settings/utils/demoDatabase.js` | C | « Does this file hold the demo account? », read-only |
| `server/src/domains/settings/utils/emailService.js` | T | JSON transport in a demo: renders, opens nothing |
| `server/src/domains/settings/models/settingsModel.js` | T | Sending is always « configured » in a demo |
| `server/src/domains/emails/models/emailLogModel.js` | T | Channel `simulated`, counted as sent |
| `server/src/domains/emails/models/siteQuoteMailModel.js` | T | A simulated quote mail counts for the daily limit |
| `server/src/domains/emails/utils/emailAutoSendScheduler.js` | T | Never starts in a demo |
| `server/src/domains/settings/controllers/authController.js` | T | `demo` and `demoCredentials` in the login options |
| `server/src/domains/settings/controllers/twoFactorController.js` | T | No suggestion in a demo |
| `server/src/domains/settings/utils/supportSessionPolicy.js` | T | Exports the « this route hands out a secret » test, reused by the guard |

`server/scripts/` ships in a release (`release.sh` copies the tracked `server/` files); there the seed installs the plugins of
`plugins-dist/`.

### 4.2 Client side

| File | T/C | Responsibility in this change |
|---|---|---|
| `client/src/components/DemoBanner.jsx` | C | The permanent band |
| `client/src/App.jsx` | T | Places it next to the subscription banner |
| `client/src/pages/LoginPage.jsx` | T | Credentials shown and filled in |
| `client/src/pages/EmailHistoryPage.jsx` | T | « Simulé » |

Consumed: MUI `Alert`, `StatusBadge`. Created: `DemoBanner` (feature-local, layout only).

### 4.3 API contract

| Method | Endpoint | Request body | Response | Notes |
|---|---|---|---|---|
| GET | `/api/auth/options` | — | adds `{ demo: true, demoCredentials: { email, password } }` | Demo only; `forgotPassword` is then `false` |

In a demo, a refused request answers `403 { error: 'Désactivé dans la démo', code: 'demo_blocked' }`.

## 5. Data model

No schema change. The demo database is a separate file. `email_log.channel` takes a third value, `simulated`, written in demo mode only.

## 6. UI / UX

- Login page: an information `Alert` above the form with the two credentials; same on a phone.
- Band: an information `Alert` in the layout, where `client/src/components/SubscriptionBanner.jsx` stands; it wraps on `xs` and never covers
  the `PageActionBar`. It cannot be dismissed.
- E-mail history: the channel reads « Simulé ».

## 7. Test plan

- Automated: 28 server tests (`server/src/tests/demo-mode.unit.test.js`, `demo-email-simulated`, `demo-jobs`, `demo-dataset`, `demo-seed`,
  `demo-server`) and 5 client tests (`DemoBanner`, `LoginPage.demo`, `EmailHistoryPage.simulated-channel`). Plugin jobs skipped (rule 5)
  have no test of their own.
- Server: demo mode off changes nothing; outbound refusal; e-mail simulated; guard on each family of rule 6, allowed
  writes still pass; boot refusal (rule 2); dataset rules 14-16; seed target refusal (rule 13); scheduled jobs.
- Client: login page with and without demo; band with and without demo; history label.
- Manual: run the seed, sign in, create a stay, produce a quote PDF, send an e-mail, try a blocked action, at 390, 900 and 1440 px.

## 8. Out of scope

- Hosting the demo (machine, firewall, DNS, nightly restart) and the marketing site.
- One demo per prospect, online sign-up.

## 9. Open questions

- Resolved (2026-09-28): one public shared demo, reset every night; demo account published on the login page.
- Resolved (2026-09-28): the marketing site has its own sub-domain. The routing on the session cookie, the `/connexion` route, the landing after logout
  and the PWA `start_url` of the first version are dropped.
- Resolved (2027-01-01): neutral seeds already ship with the product, so the demo-only replacement texts are dropped; the demo
  flag travels in `GET /api/auth/options` instead of a new endpoint; the plugin list of rule 17 is added, plugins having left the core.
- Open: the property page always saves as `multipart/form-data`, photo or not, so rule 6 refuses creating or editing a lodging from
  the screens of a demo (the rest of the lodging, prices included, stays writable).
- Open: « every write under `/api/plugins` » also refuses creating a promo code (`/api/plugins/promo-codes`).
- The iCal export link of a lodging stays readable: it is an address made to be handed out, and the data is fictional.
