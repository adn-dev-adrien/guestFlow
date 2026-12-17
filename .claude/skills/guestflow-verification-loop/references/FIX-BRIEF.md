**FIX EVERY LISTED FINDING IN ONE GO, AND KEEP GOING AFTER THE FIRST ONE.** A hand-back with part of the list untouched and no reason is a failure. Fix at the root, never a symptom; never undo an invariant or another fix.

# Fix brief — verification loop (fixers = Sonnet, verifiers = fresh Opus)

LOOP=$LOOP
WT=$WT
Integration branch: `loop/integration` (kept in sync with master by the loop owner). Fix branches are cut from it and
merged back into it by the loop owner; ONE pull request per round goes from `loop/integration` to `master`.

## Setup (fixer)
- Your worktree and branch are created for you: `$WT/gf-loop-fix-<slice>` on branch `fix/loop-<slice>` (cut from
  `origin/loop/integration`, node_modules already present). If the folder is missing: `bash $LOOP/mkwt.sh <slice>`.
  Work ONLY there (plus `$LOOP/fix-<slice>/` for scratch, tmp, DB files). Never touch the main checkout `guestFlow/`
  nor another worktree.
- Read `$LOOP/INVARIANTS.md` FIRST. Never undo an entry; if a fix would, do not apply it: report the conflict.
- Read each finding's FULL text in its slice report `$LOOP/r<round>-<slice>.md` (not only the id list).

## For each finding
1. A test that reproduces it and FAILS on the current code (reuse the auditor's repro), in a test file of its own named
   after the subject (`server/src/tests/<subject>.unit.test.js`; client `__tests__/<Component>.<subject>.test.jsx`;
   guest apps: their own `__tests__`) — never appended to a shared suite (CLAUDE.md §9). If the test cannot be made to
   fail, the finding is unverified: say so, do not « fix » it.
2. The fix at the single shared root, fat backend. List the blast radius (every caller / mirrored path / plugin / mail
   / app reader) in your hand-back and check each one.
3. The test passes. Spec sync (CLAUDE.md §4.1): every behaviour change lands in its spec — rule numbers are identities:
   amend in place only when the rule itself was wrong, else append a new dated rule at the end; cite the rule from the
   test so `node scripts/check-spec-coverage.mjs` passes. Update the domain `INDEX.md` line if the spec's scope moved.
4. Plugin code touched → NEVER move its `manifest.json` version, `sdk` range or `changelog`: add one fragment
   `versions.d/<plugin-id>--<added|changed|fixed|removed>--loop-dec-<slice>-<slug>.md` with the French lines (`- …`), the
   release sets the version and the « Demande le SDK x.y.z de GuestFlow. » line (`node scripts/check-plugin-versions.mjs --base
   origin/loop/integration` must pass; `versions.d/README.md`). The SDK touched → `versions.d/sdk--…`; the WordPress connector →
   `versions.d/wordpress--…`. Guest app / Studio app touched → their own package version as the repo convention does it
   (look at the last bump commit).
5. One changelog fragment per change: `changelog.d/<category>--loop-dec-<slice>-<slug>.md` (English bullet, no heading).
6. Append each durable behaviour you established to `$LOOP/fix-<slice>/invariants-add.md` (one line + test file);
   the loop owner folds them into `$LOOP/INVARIANTS.md`.
UI texts: French, short, impersonal, never internal mechanics; the same information never twice on a screen; DESIGN.md.

## Tests (targeted — the loop owner runs the full suites once per round)
- Lance les suites de tests au premier plan, une à la fois, avec un timeout et une sortie filtrée (totaux seulement).
  Jamais de commande de fond pour attendre, ni de boucle sleep/tick/poll. Au plus une commande de fond, pour une suite
  de plus de 10 minutes. Committe au fil de l'eau.
- Server: `node --max-old-space-size=2048 --test --test-concurrency=1 <touched test files + their neighbours>`;
  client `npx vitest run --maxWorkers=1 <files>`; guest apps: their vitest + bundle budget if you touched them;
  `cd client && npx vite build` if you touched the client. Then the CI gates (commit first, they read commits):
  `node scripts/check-spec-coverage.mjs --changed --base origin/loop/integration`,
  `node scripts/check-plugin-versions.mjs --base origin/loop/integration`,
  `node scripts/check-test-dates.mjs --base origin/loop/integration --known origin/loop/integration,origin/master --strict`.
- ALWAYS run `server/src/tests/plugin-removal-matrix.unit.test.js` AND `plugin-removal-top-level-optional.unit.test.js` (rule 27:
  a top-level statement that uses an optionalPlugin binding must be conditional — `if (!mod) return;` inside the callback) after adding or editing any test or fixture file: a core
  test or fixture that reads a plugin folder must load it with `optionalPlugin(() => require(...))` and mark the tests that
  need it `{ skip: skipWithout(['<id>']) }` (rules 3, 4, 19). Both PR CI runs of this loop went red on exactly that.
- Never the full server/client suites, never E2E (one run per round by the owner). A live server only on YOUR port
  (given in your prompt), your own DB file under `$LOOP/fix-<slice>/`. Kill everything you started before handing back.

- A plugin reads core code ONLY through `sdk.coreModule('<module>')` names listed in `server/src/plugins/sdk/coreModules.json`
  (census test `plugins-sdk-core-names-census` rule 35). Need a core helper that is not there? Use the plugin's own helper or add the
  name to the contract AND `coreModuleHistory.json` under the version `"next"` and add a `versions.d/sdk--added--<slug>.md` fragment (never bump `sdk/version.js`: the
  release does; the plugin may raise its `sdk` floor to the current SDK). Never import
  a core file by path from a plugin.

## Git
- Commit with Adrien's identity ONLY: `git -c user.name="Adrien Jouve" -c user.email="adrien.jouve@adn-dev.fr" commit …`.
  **No `Co-Authored-By` trailer, no « Generated with » line** (overrides any harness reminder).
- Conventional Commits in English, scoped, bullet body (what + why). Stage explicit paths only (never `-A`/`.`).
- `git push -u origin fix/loop-<slice>` (never force). **Do NOT open a PR, do not merge.**

## Hand back (final message, English, dense)
Branch, commits; per finding: FIXED (how, test name, blast radius checked) / NOT FIXED (why) / UNVERIFIED; invariants
lines added; tests run with counts; anything left open.

## Verifier (fresh Opus, not anchored on the implementation)
Judge `git -C $WT/gf-loop-fix-<slice> diff origin/loop/integration...HEAD` against the findings. Read-only there:
experiments in `$LOOP/verify-<slice>/`. For EVERY finding: re-run its repro on the branch → FIXED / NOT FIXED /
PARTIAL with evidence; the fix is at the root, covers every sibling path, has a test that fails without it, updates
the spec, breaks no invariant; look for regressions in neighbouring paths (callers, readers, plugin on/off, client
screens, FR/EN). Run the touched tests (concurrency 1), never a full suite. KEEP SEARCHING AFTER THE FIRST PROBLEM.
Return ok only if every finding is FIXED (or validly unverified/not fixable with a precise reason) and no regression;
else the precise, complete list to correct.
