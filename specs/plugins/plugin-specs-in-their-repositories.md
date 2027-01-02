# Each plugin's specs live in its own repository

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/plugin-specs-in-their-repositories` |
| **Created** | 2027-01-02 |
| **Author** | Adrien |
| **Related PR** | |

---

## 1. Context

Since v5.0.0 each plugin, the guest app, the studio and the WordPress connector have their own repository
(`specs/plugins/plugin-repositories.md`, `specs/site/wordpress-connector-repository.md`). Their specs stayed here: on
2027-01-02 GuestFlow holds 438 specs and no plugin repository holds any. Neither spec says where a plugin's specs go.

Consequences: a change published from a plugin's clone needs a second change, in GuestFlow, to keep its spec true; that one
waits for a pull request here, although publishing a plugin opens none. The plugin's repository cannot be understood alone,
and `npm test` there cannot refuse a new rule without a test.

A first sort, from the code paths each spec names and from which repository's code cites each rule, gives: 97 specs that
belong to one plugin, 52 that mix core and plugin rules, 12 to read before deciding, 277 that stay. The list is in
`docs/rapports/2027-01-02-plugin-specs-triage.md`. It is a proposal: each of the 161 specs of the first three groups is read before it moves.

## 2. Goal

Whoever works in a plugin's repository finds there, and updates there, the specs of what the plugin does.

## 3. Functional rules

### 3.A Where a spec lives

1. **A rule lives with the code that carries it out.** If removing the plugin removes the behaviour, the rule is the plugin's.
   A spec that only names a plugin as a caller or a screen stays in GuestFlow.
   **Sans test** — a judgement made when writing.
2. **Several plugins, one owner:** the spec goes to the plugin that provides the feature, whole; the others cite it. It is not split between plugins.
   **Sans test** — a judgement made when writing.
3. **The plugin engine, the SDK, the plugin phases, the design system and the tooling stay in GuestFlow**, whatever they name.
   **Sans test** — a judgement made when writing.
4. **The path does not change:** `specs/<domain>/<name>.md` in the plugin's repository, with a `specs/INDEX.md` there (one line per spec). The
   thousands of citations in the plugins' code stay right as they are, so no plugin source changes and no plugin needs a new version.
5. **A mixed spec is split only when both sides hold rules of their own.** The two halves keep the same path and name. Each rule keeps its number
   and lives in one half only; each half's header names the other repository and the rule numbers it holds. Otherwise the spec goes whole to its owner.
6. **The text moves, it is not rewritten.** A rule found false while sorting is listed for the owner, not corrected in passing.
   **Sans test** — a way of working.

### 3.B Finding and citing

7. **GuestFlow's domain `INDEX.md` keeps the line** of a moved spec, with `Repo: guestflow-plugin-<id>` (`guestflow-wordpress` for the connector).
   Finding a spec still takes two reads. A spec created later in a plugin needs no line here unless GuestFlow cites it.
   A laid plugin that cites a spec or a rule GuestFlow does not hold is a warning here; its own gate judges it (rule 12).
8. **A citation of a moved spec is valid in GuestFlow** when its index line names a repository: neither a stale path nor an unknown rule. A name found nowhere is still refused.
9. **A spec's name is unique across GuestFlow and the plugins**, the two halves of a split excepted. GuestFlow refuses a new spec whose name an index line gives to another
   repository, unless its header declares the split.
10. **Relative links are rewritten** when a spec moves: kept inside the same repository, otherwise the GitHub address of the target.

### 3.C Keeping specs true afterwards

11. **A change to a plugin updates its spec in the plugin's repository**, in the same pull request. A change that only touches specs needs no `versions.d/` fragment and no publication.
    **Sans test** — a way of working.
12. **The plugin's `npm test` refuses a rule added without a test**, as `ci lite` does here (`specs/tech/spec-rule-coverage.md` §3.2), for the specs of that repository against its `origin/main`.
    It also refuses a rule number the other half of a split holds, and a spec without its line in `specs/INDEX.md`. It is skipped, and says so, where `origin/main`
    or a common history with it is missing (shallow clone); it judges commits, and says when `specs/` has uncommitted changes.
    It works from the first GuestFlow release whose core kit carries it.
13. **Specs are not shipped**: neither the plugin package nor the GuestFlow archive contains them, and `fetch-plugins` does not lay them.

### 3.D Order of work

14. Plugin repositories first (the specs are added there), then one GuestFlow pull request that removes them, updates the indexes and the tooling. A spec is never
    absent from both. Nothing is merged into GuestFlow while a `release:` pull request is open.
    **Sans test** — an order of work.
15. A check before the GuestFlow merge: every rule number present before is present after, once, across all repositories,
    with the same « Sans test » and « Pending » notes.
    **Sans test** — run once by a throwaway script, its result goes in the pull request.

**Edge cases:**
- A branch opened before the move that edits a moved spec → git reports « modify/delete »; the change is carried to the plugin's repository by hand.
- An instance or a plugin version already published → unaffected, no code changes.

---

## 4. Architecture

### 4.1 Server side (`server/src/`)

None, apart from the tooling's tests (`server/src/tests/`).

### 4.2 Client side (`client/src/`)

None.

### 4.3 Tooling and documents

| File | T/C | Responsibility |
|---|---|---|
| `scripts/check-spec-coverage.mjs` | T | Reads the `Repo:` index lines (rules 7-9); runs on a plugin's clone (rule 12) |
| `scripts/rewrite-spec-paths.mjs` | T | Does not report the path of a moved spec as deleted |
| `scripts/architecture/specs.mjs`, `scripts/architecture/check.mjs` | T | An index line with `Repo:` needs no spec file here |
| `scripts/core-kit/run.mjs` | T | Runs the rule gate on the clone (rule 12) |
| `specs/README.md`, `specs/INDEX.md`, `specs/plugins/plugin-repositories.md`, `CLAUDE.md` | T | Say where a plugin's spec goes |
| `specs/<domain>/INDEX.md` | T | `Repo:` on the line of each moved spec |
| each plugin's repository, `guestflow-wordpress` | T | `specs/`, its index, one line in the README |

### 4.4 API contract

None changed.

## 5. Data model

No change.

## 6. UI / UX

No screen changes, on desktop or mobile.

## 7. Test plan

- [x] `server/src/tests/plugin-specs-moved.unit.test.js` (8): moved, unknown, duplicate and split names, wide ranges, a laid plugin's own specs, relative links, no specs laid (rules 4, 5, 7-10, 13).
- [x] `server/src/tests/plugin-specs-moved-clone-gate.unit.test.js` (9): the gate on a clone, in the kit, on a shallow clone (rules 5, 10, 12).
- [x] The comparison of rule 15 over all the repositories: 9 241 rules before and after, no note changed.
- [x] `npm test` in every plugin repository touched.

## 8. Out of scope

- Rewriting, shortening or deleting specs; checking each one against the code.
- Moving the HTML mock-ups of `docs/specs/` and the reports: they stay, linked by address.
- Checking the §4 paths of the moved specs in the plugins' repositories (`docs:check` does it only here).
- The specs' git history: it stays in GuestFlow.

## 9. Open questions

None.

**Resolved (2027-01-02, owner):**
- Mixed specs are split by rule when both sides own rules (rule 5), not moved whole to the main owner.
- The rule gate runs in the plugins' `npm test` (rule 12).
- All the specs are handled in one go, without a pilot plugin first.
