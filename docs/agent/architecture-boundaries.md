# Architecture boundaries — how to work inside them

Contract: `specs/tech/architecture-boundaries.md`. Enforcement: `npm run docs:check` (a gate of `prepush`, `verify`
and `ci lite`) against the ratchet `docs/architecture/baseline.json`. This page is the working detail behind
`CLAUDE.md` §6.1 / §6.2.

## Server

- **Where a file goes.** Business code lives in `server/src/domains/<domain>/` (`routes/`, `controllers/`, `models/`,
  `utils/`, `constants/`, `ports/`). Pure helpers with no DB and no domain knowledge go to `server/src/shared/`.
  Boot migrations go to `server/src/migrations/` and are listed in `server/src/db/bootstrap.js`. The root holds only
  the entry points and the folders listed in rule 1.
- **Order, lowest first:** `shared` → `database.js` → settings → clients → catalogue → pricing → reservations →
  payments → finance → emails → devis → calendar → plugin host → composition roots (`dashboard`, `index.js`,
  `middleware/`, `db/bootstrap.js`, `migrations/`, `scheduledTasks.js`, `tasks/`, `server/scripts/`, `plugins/index.js`). A file imports
  its own domain and the ones below it. The order is declared once, in `docs/architecture/model.mjs` (`layers`).
- **Needing something above you:** add a port in your domain (`domains/<domain>/ports/<name>.js`: a setter called by a
  composition root at boot, and a getter your code calls) or emit an event on the bus. A port exposes named
  functions, never a module by its name: it lists each function your domain calls, and the composition root supplies
  any model the function above needs. A lazy `require` inside a function is still an import. Often the better fix is to move the shared piece down into the lower domain or into
  `shared/`.
- **Tables.** Every table of `server/src/schema.sql` has one owner domain (`tableOwners` in `model.mjs`). Only the
  owner's `models/` (or `migrations/`, `db/`) writes it. Another domain reads it only through the owner's published read
  views (`read_<table>`, a plain `SELECT <columns> FROM <table>` in the owner's `models/readViews.js`), and only downward; a
  query that needs data of a domain above you moves into that domain's `models/`, behind a port of named functions (or an
  SQL fragment the owner writes and hands back through it). Plugins read core data through the views too
  (`specs/tech/owner-read-views.md`).
- **SQL** (`prepare`, `exec`, `pragma`) only in `models/`, `db/` and `migrations/`. A controller or util that needs data
  calls a named model function (`findStayDatesById`, not `query2`).
- **Plugins** write core tables only through SDK services (`server/src/plugins/sdk/coreServices.js`), and reach core
  modules only through `coreModule(name)`, whose names never change.
- **Size.** No source file above 1 500 lines; split by concern before you get there. A split file that the SDK names
  keeps a façade with the same export names.
- **Every entry point** (server, scheduled passes, `server/scripts/`, test setup) calls `db/bootstrap.js` before any
  other work. `database.js` only opens the handle.

## Client

- Order, lowest first: shared UI kit (`components/`, `hooks/`, `utils/`, `constants/`) → shell (HTTP client in
  `services/http.js`, theme, navigation) → page groups → app (`App.jsx`, router). The kit imports no shell or page
  file, the shell imports no page group, page groups do not import each other: a piece two groups share moves to the
  kit.
- One API service per domain: `client/src/services/<domain>Api.js`; components import their domain's service.

## The ratchet

- `docs:check` fails on any upward import, cycle, foreign write, misplaced SQL or oversized file that is **not** in
  `baseline.json`, and on a baseline entry that no longer happens (remove it with `npm run docs:baseline`).
- **Never add a baseline entry to make a check pass.** `npm run docs:baseline` only removes or lowers entries;
  `--allow-new` exists for one case only: re-keying after a pure move or split of files already in the baseline,
  with the before/after diff shown in the PR (same knot, new file names; no new edge).
- Touching a file that is in the baseline is the moment to take it out: break the import with a port, move the SQL
  into its model, and shrink the baseline in the same PR.
- What remains in the baseline (upward imports, cycles, a few foreign writes and SQL outside models) is emptied
  domain by domain in follow-up PRs (spec §8).
