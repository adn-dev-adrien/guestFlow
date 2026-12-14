# Architecture documentation

A browsable C4 map of the whole repository: system context (L1), containers (L2), components (L3), then code (L4) — modules, classes,
entity-relationship diagrams and four sequence diagrams — coupled with the specs. Spec: `specs/tech/architecture-docs-site.md`.

## Read it

| Command | What it does |
|---|---|
| `npm run docs:open` | Builds the site from the working tree into `docs/architecture/.build/index.html` (git-ignored) and opens it. Always current. |
| `npm run docs:build` | Same build, without opening. |
| `npm run docs:check` | The blocking check (also a gate of `npm run prepush`/`verify` and of the `ci lite` job). |
| `npm run docs:baseline` | Rewrites `baseline.json` (the boundaries ratchet): drops stale entries and lowers counts, refuses to add one (`--allow-new` only seeds it). |

`docs/architecture/index.html` is a **release snapshot**: the `/guestflow-release` skill rebuilds it into the release PR, so parallel PRs never
conflict on it. It is one self-contained file (no font, script or image fetched): open it from disk, offline.

Click a box to zoom into its level; `⌘K` / `Ctrl+K` searches boxes, modules, functions, tables, sequences and specs; the URL hash is a deep link
(`#/api/reservations`, `#/seq/self-update`, `#/spec/tech/architecture-docs-site`).

## Keep it true

Two sources: `model.mjs` (what code cannot tell) and the code itself (everything else is extracted by `scripts/architecture/`).

- **Added, moved or removed a file?** Every analysed file (`server/src`, `client/src`, the guest and studio apps, `control-plane`, the WordPress plugin;
  tests, build output and vendored code excluded) must belong to exactly one component. Add a glob to the right component's `paths` (or an `except`)
  in `model.mjs`. `docs:check` names the file and the fix. No component claims a whole source tree: a new page or plugin folder fails as unmapped
  until you place it. A server file lives in `server/src/domains/<domain>/`, which maps by itself; where two management-app components claim a file by wildcard, the `precedence` list at the bottom of the components section says who wins.
- **New component or container?** Declare it in `model.mjs` with a one-line description.
- **A spec's §4 cites a path that no longer exists?** For `Approved` / `Implemented` specs, a path written from the repository root (`server/src/…`) that
  matches no file or folder fails the check: write the current path. Abbreviated paths (`routes/x.js`) and `Draft` / `Superseded` specs only warn
  on the spec page.
- **A sequence names a function that moved?** The check says which message; update `model.mjs` (participants are model ids or file paths, each message may
  name `fn` and `file`).

A spec is linked to a box when its §4 section (or its domain `INDEX.md` line's `Code:` paths) cites a file of that box.

## Publishing

`.github/workflows/architecture-docs.yml` publishes the site to GitHub Pages on pushes to `master`. It is dormant: the job runs only when the repository
variable `ARCH_DOCS_PAGES` is `true` (after Pages is enabled with the GitHub Actions source).
