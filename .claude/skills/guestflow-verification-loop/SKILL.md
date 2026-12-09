---
name: guestflow-verification-loop
description: |
  Runs a verification loop (« boucle de contrôle / de vérification ») on everything shipped on GuestFlow's master since
  a given point, by domain, with maximum parallelism and fast convergence. Use when the owner asks to « lancer une boucle
  de vérification / de contrôle », to « auditer tout ce qui a été livré depuis… », or to « retirer un max de défauts ».
  Audits by non-overlapping slices (Opus), triages, fixes per slice (Sonnet + fresh Opus verifier), integrates on a
  dedicated branch kept in sync with master, one PR per round, squash-merge on green CI, a recap table per round,
  owner questions grouped, at most three rounds.
disable-model-invocation: true
argument-hint: "[since: tag or sha] [scope note] (e.g. v4.23.0 — omit and the skill takes the end of the previous loop)"
---

# GuestFlow verification loop

The method that converged on 2026-12-09 (PRs #1276, #1283, #1284: 5 high, 28 medium, 52 low found and fixed in one
day). Follow it as written; the lessons at the end are what made it converge where earlier loops did not.

Arguments: $ARGUMENTS

## 0. Rules that frame everything
- **Owner's rules (Adrien):** a recap TABLE per round by sector (high / medium / low / state); every decision through
  `AskUserQuestion` (recommended option first), grouped, never in prose; concise progress lines, no narration; tokens
  spent on speed inside the decided scope, never on widening it; a slice with no finding is never relaunched; stop at
  the first round with no high/medium and no regression, cap **3 rounds**; one PR per round from the integration
  branch; Claude squash-merges on green CI (never `--admin`, never a force-push); no release cut by the loop.
- **Never touch the owner's main checkout** (another session works there): everything happens in worktrees under
  `$WT=…/guestflow-dev/worktrees`. Never `git add -A`. Commits carry the owner's identity only, no `Co-Authored-By`.
- Agents: « Lance les suites de tests au premier plan, une à la fois, avec un timeout et une sortie filtrée (totaux
  seulement). Jamais de commande de fond pour attendre, ni de boucle sleep/tick/poll. Au plus une commande de fond,
  pour une suite de plus de 10 minutes. Committe au fil de l'eau. » — in every brief, word for word.
- Production: read-only snapshot only if the owner grants it in this session (the harness may refuse SSH: then drop
  the prod-data slice and say so).

## 1. Set up (≈ 10 min)
1. `LOOP=<session scratch>/loop-<tag>` holding: `SCOPE.md`, `AUDIT-BRIEF.md`, `FIX-BRIEF.md`, `INVARIANTS.md`,
   `DATA-DECISIONS.md`, the scripts, and later `r<n>-<slice>.md` reports and `r<n>-summary.md` tables. Start from
   `references/AUDIT-BRIEF.md`, `references/FIX-BRIEF.md` (replace `$LOOP`/`$WT`), the previous loop's
   `INVARIANTS.md` + `DATA-DECISIONS.md` (memory `boucle-*` notes say where), and append the owner decisions taken
   since (dated « DD » lines).
2. Range: `git log --oneline <since>..origin/master`; size it: `git diff --numstat <since>..origin/master` grouped by
   top folder and plugin. Cut **non-overlapping slices** (≈ 10–13): money (pricing / reconciliation / finance-devis),
   reservations-calendar-sas, privatization (composed stays), hourly-resources, emails, guest-app-stay,
   guest-app-bath-demo, guest-app-maps-sw, studio, plugins-misc (package hygiene incl. every manifest), site
   (WordPress connector + live site read-only, never submit / buy / book), suites-ci (the only one allowed to run full
   suites). Write `SCOPE.md` as `references/SCOPE-example-2026-12.md`: per slice, the PR numbers and paths it owns,
   the boundaries, the « seen outside my slice » rule.
3. Integration branch: `git branch loop/integration origin/master`, worktree `$WT/gf-loop-integ`, `npm ci` at root,
   `server/`, `client/`, both guest-app apps, control-plane server/client (one background command). Push the branch.
   Audit worktree `$WT/gf-loop-audit` detached at the audited sha; **clone** node_modules with `cp -Rc` (APFS, seconds,
   no disk) — never `npm ci` again. `scripts/mkwt.sh <slice>` creates fix worktrees the same way.
4. Watch the machine: `uptime`, `vm_stat`, `sysctl vm.swapusage`. Another session may be running suites (load > 40
   is common): auditors read code and run targeted tests only; defer `suites-ci` until the load allows.

## 2. Round 1 — audit (12 Opus agents in parallel, background)
- One `Agent` (model opus, general-purpose) per slice, prompt = pointer to `SCOPE.md` + `AUDIT-BRIEF.md` +
  `INVARIANTS.md`, the read-only worktree, the sha, a unique port (`4900 + 10·i`), the report path `r1-<slice>.md`,
  the foreground-tests sentence. Reports come back one by one: **triage each as it lands** (fix / needs-owner /
  accept-in-spec) and launch its fixer at once — never wait for all reports.
- Each report: previous findings re-proved (round ≥ 2), findings as families with repro + one root fix + test + spec,
  « checked and sound », « seen outside my slice » (route those to the owning slice's fixer).
- `suites-ci`: full suites once per round on a detached copy of the integration head; classify REAL / FLAKY / ENV;
  time-shifted runs (year end, DST, month ends); one-test-file-per-subject check.

## 3. Fix per slice (Workflow `scripts/loop-fix.js`)
- `Workflow({ scriptPath: scripts/loop-fix.js, args: { slice, round, ids, decisions, port, loopDir: $LOOP,
  worktrees: $WT } })` → Sonnet fixer on `fix/loop-<slice>` cut from `origin/loop/integration` → fresh Opus verifier
  (re-runs every repro, hunts regressions) → at most one refix pass → verdict. `ids` carries the exact findings and
  the fix the triage chose (one place, failing-first test, spec rule, plugin bump); findings that wait for the owner
  are named as NOT yours. Group small slices into one fixer when they share files (e.g. `r2-guest-app`).
- Not ok after two passes? Launch a new workflow pass with the verifier's precise list (same branch, « do not
  recreate »), or fix the two-line leftovers yourself. The 2026-12 loop needed up to 4 passes on one money finding:
  acceptable when each pass is a precise verifier list, not a re-audit.
- Verified → `git -C gf-loop-integ merge --no-ff origin/fix/loop-<slice>`; manifest conflicts (every slice bumps
  the same plugins) → `scripts/resolve-manifest.py <files>` (max version, union of changelog entries, higher SDK
  floor); code conflicts between two verified branches (e.g. both refactored `pricing/discounts.js`) → a dedicated
  `pricing-merge` fixer + verifier, never a hand merge of money code. Append each `fix-<slice>/invariants-add.md`
  to `INVARIANTS.md`. Merge `origin/master` into the integration branch whenever it moves (other sessions ship).
- Owner questions: collect `needs-owner` items, ask in one `AskUserQuestion` (≤ 4 questions, 2–4 options,
  recommendation first) when the fixers are busy; fold the answers into `decisions` of the next fixers and into
  `INVARIANTS.md`.

## 4. Close a round
1. `npm run prepush -- --base origin/master` on the integration worktree (own E2E ports), fix what it refuses.
2. Write `r<n>-summary.md` (`references/summary-table-example.md`) and post it to the owner.
3. `gh pr create --base master --head loop/integration` with a per-slice table body; then in ONE background command:
   `gh pr checks <PR> --watch --fail-fast && gh pr merge <PR> --squash --subject "…(#PR)"` (**no `--delete-branch`**:
   the integration branch lives on). Red → `gh api repos/…/actions/jobs/<id>/logs --allow-escape-sequences | sed
   's/\x1b\[[0-9;]*[a-zA-Z]//g'`, grep `✖ |failing tests:`, fix on the integration worktree, push, re-arm the watch.
   « merge conflicts » → merge master in (resolve-manifest for manifests), push, re-arm.
4. After the merge: merge master back into `loop/integration` (identical content), detach the audit worktree on the
   new master, remove the round's fix worktrees and `fix/loop-*` branches (local + origin).
5. Round 2 = only the slices that had findings, each report starting with HOLDS / REGRESSED / PARTIAL per previous
   finding, then a full re-audit of the slice with focus on the changed code and on what master merged meanwhile.
   Round 3 (cap) = verification only, grouped (4 verifiers), fix what it finds, final PR, stop.

## 5. Finish
- Memory: `release-a-venir` (plugins bumped, connector to deploy, after-install checks), the loop's project note,
  decisions as `feedback` notes. Specs hold the dated Resolved answers.
- Cleanup: worktrees `gf-loop-*`, local and remote `fix/loop-*`, temp logs, Playwright snapshots agents left in the
  main checkout (`.playwright-mcp/` by timestamp), scratch copies in `$LOOP/verify-*`, `$LOOP/r*-*/` (keep the `.md`
  reports and briefs). Leave `loop/integration` on origin, synced to master. Recap in two lines.

## 6. Lessons that made it converge (do not relearn them)
- Pipeline, don't batch: triage + fixer the minute a report lands; a Workflow per slice (one notification) instead of
  Agent chains (one wake-up per step).
- Fixers break CI in three ways, every time — put them in FIX-BRIEF and check them yourself before the PR:
  (1) a core test or fixture that reads a plugin folder must `optionalPlugin(() => require(...))` and guard the tests
  with `{ skip: skipWithout([id]) }` + `if (!mod) return;` (run `plugin-removal-matrix` and
  `plugin-removal-top-level-optional` after any test edit); (2) every new changelog entry ends with « Demande le SDK
  x.y.z de GuestFlow. » equal to the `sdk` floor (`sdk-v2-plugin-ranges`, `plugin-core-hardening-floor`); (3) a
  plugin reads the core only through `coreModules.json` names (`plugins-sdk-core-names-census`).
- Two verified branches can be individually right and jointly wrong (round-2 regression on composed tax came from
  two round-1 fixes meeting): the round-N+1 auditors must re-prove round-N fixes on the merged tree, not on their
  branch.
- Duplicate rule numbers appear when two fixers append a rule to the same spec: renumber at integration,
  `check-spec-coverage` refuses them.
- A test or spec cited by code must be `Implemented`; a phased spec is marked Implemented for its delivered phase.
- No `timeout` binary on macOS: rely on `--test-timeout`, never `timeout 600 node …` (it silently prints nothing).
- Keep the owner informed with one line per event and the table per round; ask nothing in prose.
