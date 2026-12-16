# Test redundancy audit — fewer tests, the same coverage, no duplicate

| Field | Value |
|---|---|
| **Status** | Implemented — phase 1 (rules 1–9) and the first wave of phase 2 (rules 10–12) delivered 2026-12-16 |
| **Branch** | `feature/ci-frugality` (phase 1: the audit and its report); phase 2 on its own branch once Adrien has chosen |
| **Created** | 2026-12-16 |
| **Author** | Adrien |
| **Related PR** | (link once opened) |
| **Builds on** | [`test-suite-overhaul.md`](test-suite-overhaul.md) (phase 6 folds one-off instances into invariant probes), [`spec-rule-coverage.md`](spec-rule-coverage.md) (rule citations), [`ci-lite-local-proof.md`](ci-lite-local-proof.md) (where the suites run) |

---

## 1. Context

GitHub Actions flagged the account on 2026-12-12 for its consumption (≈ 50 000 job-minutes a month). Since
`ci-lite-local-proof` the full suites run on the Mac, so the number of tests no longer costs GitHub minutes. It still
costs `npm run verify` 28 minutes per pull request, and every extra test is one more chance of a flaky red.

On 2026-12-16 the repository held ≈ 27 000 tests: server 17 835 in 1 721 files (1 040 of them in plugin folders),
client 5 670 in 1 342 files, control-plane 508, E2E 250, plus the guest app and the Studio. Many were written one
rule at a time, by successive review loops, each with its own fixture. Nobody knows how many prove what another
test already proves. Adrien (2026-12-16): « être moins gourmand en nombre de tests pour avoir toujours autant de
couverture mais aucun doublon ».

## 2. Goal

Measure the redundancy before deleting anything. The deliverable is a report listing the tests that add nothing,
measured and not guessed. Phase 2 then removes or merges the ones Adrien accepts, and proves that coverage is
unchanged.

## 3. Functional rules

### 3.1 Phase 1 — the measure

1. **Scope.** The server suite (`server/`, core and plugins), the client suite (`client/`), the guest app and Studio
   suites, the control-plane suite. E2E is out of scope (§8).
2. **Per-file coverage.** For every test file F, its own V8 coverage of production code: lines and branches, in the
   files of the same package that are not tests, fixtures or test helpers. Each file is measured in its own process so
   nothing leaks from one file to another. The server runs the whole suite at once with a preloaded collector
   (`scripts/test-audit/v8-collector.cjs`, through `NODE_OPTIONS`), because each file already runs in its own process,
   which tags its dump with the test file that owns it. Each measured process leaves a `.started` marker; one that left
   no dump lost its coverage, and its owner is unmeasured. A file's cost is the wall time of the process the runner started for
   it (module load, hooks and tests; its children run meanwhile and are not added), or the reporter's duration of its tests
   when that process left no dump. The Vitest suites
   can run one process per file. The audit is a one-off run on the Mac: hours are acceptable, and wrong attribution is
   not. Before the full run, the method is proved on 20 files per suite: run on its own, a file's coverage must equal
   what the full run attributed to it. The collector preloaded into each process wraps the `child_process` launchers
   (`fork`, `spawn`, `exec`, `execFile` and their sync forms) so a child given an explicit `env` still inherits it and
   its coverage is attributed to the spawning file; the wrappers keep every property of the original, in particular
   `util.promisify.custom`, so `promisify(execFile)` still resolves to `{ stdout, stderr }`.
   A child that never dumps (a test's `kill('SIGKILL')` of the app it started) leaves its `.started` marker alone, and
   that test file is reported unmeasured — never a candidate, never covering another — rather than judged on its own
   process alone.
3. **Rules cited.** For every file, the spec rules it cites, read exactly as `scripts/check-spec-coverage.mjs` reads
   them (one shared parser, no second regex) and **from the files the gate lists** (`citationFiles` in
   `scripts/check-spec-coverage.mjs`: `.test.js` only in a plugin's `tests/`, never its fixtures), so a rule counts as
   many citing files here as the gate sees.
4. **Unique contribution.** For every F, `unique(F)` = the lines and branches F covers that no other file of the same
   suite covers.
5. **Redundant file.** F is *redundant* when `unique(F)` is empty **and** every rule F cites is cited by another file
   that is kept. Decisions are taken one file at a time, the most expensive first (measured duration, then test count; the
   repository keeps no flakiness history), and the totals are recomputed after each removal. Two files that cover each
   other are therefore never both marked redundant. A file that failed, or whose tests were all skipped, covers nothing:
   it is never counted as the file that holds another's lines, and a file whose tests were all skipped is never a
   candidate.
6. **Coverage is not the assertion.** Equal coverage does not mean equal checks. For every redundant file, a reviewer
   (a fresh Opus agent, given F and the kept files that cover it) classifies it as one of:
   - **delete**: every expected value of F is also asserted by a kept file;
   - **merge**: some expected values of F are asserted nowhere else; they move into the kept file, usually as a row of
     a table-driven test, and F goes;
   - **keep**: F proves an outcome the others do not (an error path asserted, a rounding, an ordering), and the
     reviewer names it in one line.
   > **Sans test** — a judgement by a reviewer reading the assertions, recorded in `classification.json`; no script decides it.
7. **Duplicates inside files.** Coverage per file does not see two `it` that repeat each other. The tool also lists
   pairs of tests whose normalised body is identical (same AST once literals are abstracted) or whose title and cited
   rule are identical, with their files.
8. **The report.** `docs/rapports/2026-12-test-redundancy-audit/index.html` is self-contained (no font, script or
   image fetched from elsewhere) and has one chart per finding: per suite, the tests and files, how many are redundant
   and the `verify` time they cost; the families (folder or spec domain) that hold the most redundancy; the split
   delete / merge / keep. Under the charts sits the list of candidates, filterable by suite and family, each with its
   reason. `candidates.json` sits next to it, with the machine-readable list phase 2 consumes. The report states the
   expected gain in tests, files and `verify` minutes. Nothing is deleted in phase 1.
9. **Re-runnable.** `node scripts/test-audit/run.mjs [--suite server|client|guest|studio|control-plane]` rebuilds the
   measure and the report from the tree. It is not part of `verify` and not part of any CI.

### 3.2 Phase 2 — the removal (decided by Claude, Adrien informed)

10. **Claude decides, file by file, on the reviewers' verdicts** (Adrien, 2026-12-16: « je veux surtout que tu fasses le
    travail à ma place » — the report is no longer a form he fills in). Fresh Opus reviewers classify each candidate as
    rule 6 says; Claude applies the `delete` and `merge` verdicts and keeps every `keep` and every doubt. The first wave
    takes the candidates that make 80 % of the redundant time (398 of 948 files on 2026-12-16); the rest follows only if
    the first wave pays. Adrien receives a short summary (tests and files removed, `verify` minutes saved, the rule 11
    proof). It is one pull request per wave (`moins-de-pr-pour-la-ci`).
    Phase 2 refuses a `candidates.json` whose `sample` is not 0 (the committed one is the 20-file sample of phase 1):
    `assertFullAudit(candidates)` in `scripts/test-audit/redundancy.mjs`, called first by whatever consumes the file.
    *First wave, 2026-12-16:* of the 398 candidates reviewed, 3 were deleted, 77 merged into kept tests and 318 kept —
    equal coverage rarely meant equal checks. 80 test files and ≈ 1 minute of cumulated test time went; the 550 remaining
    candidates (20 % of the redundant time) are not pursued: the first wave showed the gain is not in duplicates.
11. **The proof of unchanged coverage.** Before and after, on the same tree apart from the tests, per suite: the
    covered lines and branches of production code are identical (the same set, not only the same percentage), and
    `check-spec-coverage` finds every rule still cited. The PR body gives both tables. A single line lost means the
    PR goes back to merge or keep for that file. The per-suite union can hide a loss when the « before » run is degraded
    (a loaded machine left files unmeasured), so the decisive check is per removed file: every line and branch arm it
    covered before is covered after, a file unmeasured before being measured alone on the base tree.
    > **Sans test** — a one-off proof per pull request, run with the audit's cache and given in the PR body.
12. **No test rewritten to pass.** A merge moves expected values into a kept test. It never loosens an assertion,
    never adds a `skip`, never widens a tolerance. A literal date a merge carries over keeps its value and is marked
    `// date-literal-ok` when nothing compares it with today (server-test-isolation rule 7).
    > **Sans test** — a review rule on the merge diff, not a behaviour a test can pin.
## 4. Architecture

### 4.1 Server side (`server/src/`)

No production code changes. Phase 2 deletes or merges files under `server/src/tests/` and
`server/src/plugins/*/tests/`.

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| tests | `server/src/tests/test-audit.unit.test.js` | C | Rules 4, 5, 7 on recorded coverage fixtures |
| tests | `server/src/tests/test-audit-collector-env.unit.test.js` | C | Rule 2: children launched with an explicit `env` stay measured; a node child that dies without dumping makes its owner unmeasured |
| tests | `server/src/tests/test-audit-file-failure.unit.test.js` | C | Rule 5: a file failing at file level counts as failed |
| tests | `server/src/tests/test-audit-scope-report.unit.test.js` | C | Rules 1, 8, 9 |

### 4.2 Client side (`client/src/`)

No production code changes. Phase 2 deletes or merges files under `client/src/**/__tests__/`, the guest app, the
Studio and the control-plane tests. No component is consumed or created.

### 4.3 Scripts and reports

| Area | File | T/C | Responsibility |
|---|---|---|---|
| scripts | `scripts/test-audit/run.mjs` | C | Rule 9: runs the measures per suite, the calibration (`--sample N`) and builds the report |
| scripts | `scripts/test-audit/coverage.mjs` | C | Rule 2: per-file V8 coverage reduced to Istanbul lines and branch arms, attribution by process, cache in a gitignored work folder at the repository root |
| scripts | `scripts/test-audit/v8-collector.cjs` | C | Rule 2: preloaded into every `node:test` process (and those a test spawns); tags the process with its owner test file and dumps its V8 coverage of production scripts |
| scripts | `scripts/test-audit/production-filter.cjs` | C | Rule 2: what counts as production code (not a test, fixture, helper or dependency) |
| scripts | `scripts/test-audit/node-reporter.mjs` | C | `node:test` reporter: tests, outcome and duration per file |
| scripts | `scripts/test-audit/redundancy.mjs` | C | Rules 4, 5, 7: unique contribution, greedy order, body/title duplicates |
| scripts | `scripts/test-audit/report.mjs` | C | Rule 8: the self-contained HTML report |
| scripts | `scripts/test-audit/tools.mjs` | C | Paths and the helpers taken from the repository's own installs (`@babel/parser`, `vite`, `ast-v8-to-istanbul`) |
| scripts | `scripts/test-audit/provider-register.mjs`, `scripts/test-audit/provider-hooks.mjs` | C | Rule 2: lets a package's Vitest load the coverage provider from the audit's prefix |
| scripts | `scripts/spec-rule-citations.mjs` | C | Rule 3: the citation parser, extracted from `scripts/check-spec-coverage.mjs`, which imports it |
| reports | `docs/rapports/2026-12-test-redundancy-audit/index.html`, `docs/rapports/2026-12-test-redundancy-audit/candidates.json`, `docs/rapports/2026-12-test-redundancy-audit/calibration.md` | C | Rule 8 and the rule 2 calibration |

The Vitest coverage provider `@vitest/coverage-v8` (at the package's own Vitest version) is installed with
`npm install --no-save --ignore-scripts` into a prefix under the gitignored work dir (`.test-audit-work/vitest-provider/<package>/`),
never in the package: its `node_modules` and lockfile stay as `verify` uses them. Vitest finds it through
`scripts/test-audit/provider-register.mjs` (a `--import` hook that redirects the one specifier `@vitest/coverage-v8`) and
`VITEST_SKIP_INSTALL_CHECKS`; the prefix holds a link to the package's own `vitest`, so there is one Vitest.

### 4.4 API contract

None.

## 5. Data model

None.

## 6. UI / UX

No application UI. The report is HTML that Adrien reads, opened in Safari once it is ready.

## 7. Test plan

### Server unit tests
- [x] `test-audit.unit.test.js`: a file covered entirely by another one is redundant; two files covering each other leave
  one kept; a file citing a rule no other file cites is kept; the greedy order follows the cost; identical normalised
  bodies are paired and different literals are not.
- [x] `check-spec-coverage` keeps its tests green on the extracted parser.

### Manual verification
- [x] Rule 2 calibration on 20 files per suite (equality of attribution), written in the PR.
- [ ] The report opens from disk without network, in Safari, on a phone width too.

## 8. Out of scope

- E2E: 250 tests that prove integration. Unit coverage cannot judge them; phase 8 of `test-suite-overhaul` handles
  demoting the E2E tests that only prove unit-level rules.
- Rewriting families onto shared builders or invariant probes (`test-suite-overhaul` phases 5–6). The audit tells which
  families are worth that work first.
- Mutation testing. It would be the strict proof of « same checks », but it is too costly on 27 000 tests. The
  reviewer of rule 6 stands in for it.

## 9. Open questions

None at drafting. The choices of phase 2 are made in the report.
