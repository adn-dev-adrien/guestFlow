---
name: guestflow-flaky-test
description: |
  Fixes a GuestFlow test that fails in CI without the change under test being at fault — a « test fragile », a check that
  passed on re-run, a red E2E/Vitest/node job on an unrelated PR or release. Finds the cause from the CI evidence
  (log, Playwright trace), rebuilds the test on a state it controls instead of a race against the runner or the
  calendar, proves the fix (mutation, CPU load, dirty base), ships it as an ordinary PR merged on green CI, and treats
  every further red test met in that CI the same way, in the same PR. Use when the owner says a test is flaky, failed
  once then passed, or asks to fix a CI test failure.
argument-hint: "[test name or CI run URL] (omit: the last red run of the current PR)"
---

# guestflow-flaky-test

The method of PR #1302 (2026-12-11): three tests that failed « once » — a Vitest spinner check, an E2E that clicked
through another page, an E2E dated in the past — each rebuilt on something the test controls. A re-run is never the
fix; it only hides the test until the next release.

Arguments: $ARGUMENTS

## 0. Is it really the test?

A failing test is fragile only when the product is right. Before touching it:

- Read the assertion that failed and the spec rule it cites (`specs/**`). If the product breaks the rule, this is a
  product bug: stop here and treat it as one (spec, fix, changelog fragment) — never loosen the test.
- `gh run list --branch master --limit 10 --json databaseId,workflowName,conclusion,createdAt` — is master red on the
  same job too? Then the failure is not this PR's.
- Infra, a missing secret, the GitHub API down → stop and say so; nothing to fix in the test.

## 1. Evidence, not hypotheses

Never guess a cause from the test's text alone. Get what the runner saw:

```bash
gh run view <run> --log-failed 2>&1 | sed 's/^.*Z //' | grep -E "✘|×|Error|Expected|Received|Timeout|failed" | head -30
gh run view <run> --attempt 1 --log-failed …           # after a re-run, the first attempt holds the failure
```

**E2E** — the suites live in the `guestflow-e2e` repository (specs/tech/e2e-repository.md): an E2E test is fixed, proved and merged there,
on its `main`, never here; after a fix that blocked a release, only `npm run release` runs again. Its weekly run is read with
`--repo adn-dev-adrien/guestflow-e2e`. **Download the Playwright report** (the `smoke` job uploads it) into the scratchpad:

```bash
gh api repos/<owner>/<repo>/actions/runs/<run>/artifacts --jq '.artifacts[]|"\(.id) \(.name)"'
gh run download <run> -n playwright-report -D <scratchpad>/ci-<run>
```

`data/*.png` is the screen at the failure; `data/*.md` the error context; `data/*.zip` the trace. Unzip the trace and
read it with Python rather than the UI:

- `<n>-trace.trace`, lines of `type` `before`/`log`: every action with its timestamp (« performing click action »,
  « click action done », « navigations have finished »).
- `<n>-trace.network`, `snapshot.request.url` + `_monotonicTime`: which API calls happened, and when, against the
  actions.
- `frame-snapshot` entries: `frameUrl` per moment (did the URL change after the click?), and the DOM (`html`) to
  look for an overlay, a second element of the same name, the record the page actually picked.

Those answer « did the click land? did anything navigate? which resource was on screen? was the request ever
sent? ». Write the cause down in one sentence with the line of evidence that proves it.

**Vitest** — the failing line and its query are usually enough; the question is what that query waits for, and how
long.

## 2. The four causes met so far, and their fix

| Cause | Symptom | Rebuild the test so that… |
|---|---|---|
| **Race against the clock** | `findByRole(…)` / `waitForResponse` timing out at its default (1 s Vitest, 5 s Playwright) on a busy runner | the test **holds the transient state itself** (a deferred promise it resolves when it chooses), and asserts on the **element it already holds** (`within(button).getByRole('progressbar')`, `toHaveAttribute('aria-disabled', 'true')`), never a role query over a whole MUI dialog. Click through `clickSendWhenReady`-style helpers that wait for the control to be live. |
| **Path through an unrelated page** | the test reaches its screen by clicking another page's button; the click lands, nothing follows | the test **opens its screen by the URL** that button produces (`/passages/nouveau?resource=<own id>&date=<today>`), then waits for the screen's own heading/field. The other page's button is covered by its own tests. |
| **Shared base** | the page shows « the first » resource/client — another suite's; or a record a previous run left open answers for this run | every record is **the suite's own**: use the ids the seed returned, never `.first()` of a list; names are **per run** (`RUN.toString(36)` mapped to letters) and **cannot contain one another** — the matcher finds a last name *inside* a counterparty, so « ToutAlpha » matches « TOUTALPHA<run> ». |
| **Calendar** | `409 « Impossible de réserver dans le passé »`, a window that closed, a month that changed year | **every date is an offset from today**, keeping the gaps the rule measures (read the rule: rule 2 of reconciliation measures a credit against the due date ±15 days, so only the gaps matter). A stay that must sit in the past: book it ahead, then `setReservationDates`. `date-literal-ok` only for a date nothing compares with today, with its reason. |
| **Waiting on a sign the loading state shares** | `Unable to find role …` with the accessible tree showing the page's title **and a progressbar**; or a label asserted that another state also changes (a Save named « Calcul du prix… » while a preview runs) | the test waits for **what only the ready state has** (`ficheShown()`: the title, then the spinner gone), and asserts **the property it claims** on the element it holds (`toBeDisabled()`), never a name that follows something else. Fix it in the shared fixture so every suite of the page gets it (PR of 2026-12-11: 17 suites). |
| **Acting while the page still works** | an E2E click stuck at « performing click action » / « waiting for stable » after a change that starts several reads (switch, dates typed one by one) | reach the state in **one** step (dates in the URL) and wait for the page's own busy signal to clear (`fieldset[aria-busy]`) before acting. If what then fails is the product (a late answer overwriting a reset), it is §0: a product bug, fixed with a unit test that holds the late answer — **outside `act`** when the race is between a promise and React's render, since `act` renders before the microtasks and hides it. |

A new cause → fix it on the same principle (the test decides the state it asserts on; nothing depends on speed, on
today, or on what else the base holds) and add a row here in the same PR.

Never: raise a timeout alone as the fix, add `waitForTimeout`/`sleep`, retry inside the test, `test.skip`, or change
product code to suit a test.

## 3. Prove the fix

All three, before pushing:

1. **Mutation** — break, in the product, the behaviour the test claims (remove the busy guard, the spinner…): the
   test must fail. Restore the file. A test that still passes proves nothing.
2. **Load** — saturate the CPU (`for i in 1 2 3 4 5 6 7 8; do (yes > /dev/null &); done`, `pkill -x yes` after)
   and run it 15 times (Vitest: a loop; Playwright: `--repeat-each 8`). All green.
3. **E2E only — dirty base** — run the file three times **without** `wipe-db`
   (`npx playwright test <file> --project=<project> --no-deps`), then the full suite once on a clean base
   (`npm run e2e`, in `guestflow-e2e`). Without `--no-deps`, `--project` runs the whole dependency chain.

For a date fix, also `node scripts/check-test-dates.mjs --base origin/master --known origin/master --strict` — it
reads **committed** lines: commit first (a temporary commit, then `git reset --soft HEAD~1`, is fine).

## 4. Ship

- Work in a worktree on a new branch from `origin/master` (`fix/<test-subject>`), never on the checkout's branch.
  An E2E fix goes in a worktree of `guestflow-e2e`; the checkout it tests (`--guestflow <folder>`) needs `npm ci` at the root, in `client/`,
  `server/` **and** `server/src/plugins/guest-app/apps/studio/` (the global setup builds the Studio). macOS has no `timeout`.
- A test under `server/src/plugins/<id>/` or `client/src/plugins/<id>/` belongs to the plugin's own repository (CLAUDE.md §5.7):
  fix it in the clone `../plugins/<id>`, then move the lock here; never edit the laid copy.
- A changelog fragment like any merged change (CLAUDE.md §10): `changelog.d/changed--<branch-slug>.md`, one bullet
  starting « Tests: » that names the tests and what they no longer depend on. No version bump. When the test's path
  changes (opened by URL, dates made relative), add one dated line to the spec's Test plan saying how the test now
  reaches its state and why.
- One commit per test, body = symptom, cause (with the evidence), rebuild, proof. Commits under the owner's name
  alone.
- PR: one section per test (same four points), the verification numbers, and the known time-bombs left (literal
  future dates in other suites).
- Push with `npm run verify` (CLAUDE.md §5.1 step 5): it runs the full unit suites, pushes and publishes `local/verify`.
  Then CI and merge in **one** background command, squash (the owner's standing rule): wait until the head SHA is the
  pushed one and the expected checks (`ci lite`, `local/verify`) exist, `gh pr checks <PR> --watch --fail-fast`, re-read the buckets, then
  `gh pr merge <PR> --squash --delete-branch`. A network error from `gh` is not a red CI: re-read the checks and
  watch again.
- **Another test goes red** (in `npm run verify`, or in a weekly full run on GitHub)? Same method, same PR: stop the watcher (so nothing merges), steps 0–3 on the
  new failure, `npm run verify` again, update the PR body, watch again. Repeat until green.

## 5. Close

Remove the worktree (`git worktree remove`, `git worktree prune`), check no server is left on 3000/4000 and no
`yes` is running, delete the scratchpad files you made, and update the memory note that tracked the flake (fixed, by
which PR; time-bombs left).
