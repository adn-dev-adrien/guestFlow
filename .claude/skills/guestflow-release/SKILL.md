---
name: guestflow-release
description: |
  Cuts a new GuestFlow release. Use when:
  - the user asks to "release", "publish", "tag", "faire une release", "publier une version"
  Derives the version, runs the pre-flight (weekly runs read, package check), proves the tree twice (`local/verify`, `local/e2e`), folds the changelog, writes the operator digest,
  opens the release PR, waits for the merge on its own, tags, and watches the workflow.
disable-model-invocation: true
argument-hint: "[version] (e.g. 1.2.0 — omit it and the skill derives it)"
---

# GuestFlow release workflow

Release version: $ARGUMENTS

**A release runs end to end from one request.** The user asks, and next hears from you when the
release is published. Version number, suites, changelog, digest, PR, **merge**, tag, workflow: all
yours. Do not stop to ask for confirmation between steps; §11 lists the only situations that justify
stopping. Once it is published, step 9b asks the user to install it and runs the post-install checks
the release queue lists.

**The merge authorisation is narrow, and step 6 is where it is spent.** It covers the release PR of
the run you are in, and nothing else in this repository — read §6 before using it.

**The release branch comes first, and its open PR locks `master`** (loop dec3 release-3). The branch `release/vX.Y.Z` is cut at step 2, the
fold and the bump (steps 3-4) take two minutes, the PR is opened at once (step 5), and every check — the packages, the
whole suites, the E2E and the plugin removal matrix — runs **once, on the release tree**, not on a `master` that moves under it. While a PR titled `release:` is open
(`gh pr list --state open --search 'release: in:title'`), **no session merges anything into `master`** (CLAUDE.md §5.1 step 7); the only
merges allowed are the fixes this run itself needs (a red found by a check), through the ordinary cycle.

`master` is the release branch, so a release is a **PR merge followed by a tag on master**. Never
push the version bump straight to master (CLAUDE.md §5.2).

**Publishing a release does NOT deploy it.** The archive sits on the GitHub release until the
operator installs it from Réglages → Système et mises à jour. Never SSH into the production host to
"finish" a release.

---

## Before step 0 — Make sure this is master's copy of the skill

This file is loaded from whatever branch the main checkout has out, and that is often an old feature
branch another session is working on. Its copy of the skill can be weeks behind master's, and a
release run from it misses every rule added since (on 2026-12-04, v4.15.0 was cut from such a copy: it
bumped no lockfile and the PR's CI went red on rule 58). Compare first:

```bash
git fetch origin
git diff --quiet HEAD origin/master -- .claude/skills/guestflow-release/ \
  || git show origin/master:.claude/skills/guestflow-release/SKILL.md
```

If the second command prints anything, the copy you were given is stale: **read master's copy it
printed and follow that one**, not this one. Say so in one line.

---

## Step 0 — Take the release queue

Every development session that merges a change appends to an **ephemeral queue** in this project's
Claude auto-memory directory (the folder `MEMORY.md` lives in): `release-a-venir.md`, the lists
*after install — Claude* and *after install — the user* (and, for sessions that predate the fragments,
*plugins and packages to publish*) — one block per PR. Read it first:

1. **Read** `release-a-venir.md`. Missing or empty lists → say so in one line and carry on.
2. **Move** its whole content into `release-en-cours.md` in the same directory, headed with the version
   once step 1 has settled it, and **reset** `release-a-venir.md` to its header and three empty lists,
   so that a development finishing during the release queues for the *next* one. If a
   `release-en-cours.md` from an earlier release is still there, its post-install items were never run:
   keep them in the new file under « Reliquat vX.Y.Z », do not drop them.
3. **Print the plan of the release** — the versions are no longer chosen by the pull requests that change a
   plugin or the SDK: each leaves a fragment in `versions.d/`
   (`versions.d/README.md`), and this release decides every version from them (specs/plugins/release-versions-from-fragments.md).

   ```bash
   node scripts/apply-version-fragments.mjs --plan
   ```

   It prints one plan for the whole release — core, SDK, each plugin still here: old → new, level, number of
   fragments — and writes nothing. **The list « plugins to publish » is derived from it** (every plugin whose line moves),
   not read from the queue; a plugin the old queue names that the plan does not move, or the reverse, is reported (not a
   stop). A `STOP —` line (an SDK major: its fragments *changed* or *removed* an entry point) is the user's decision —
   `AskUserQuestion`, then step 4 passes `--sdk-version X.0.0`. The core line of the plan is the one step 1 settles.
   **The WordPress connector has its own repository** (`connectors.wordpress` of the lock,
   specs/site/wordpress-connector-repository.md): no release sets its version, it is published on its own
   (`node scripts/publish-plugin.mjs prepare|check|publish wordpress --repo <clone>`). The release workflow still packages the
   locked one (bridge version): a site older than 1.45.0 is offered that one only, whatever the index lists.

Update the `MEMORY.md` lines of both files to match.

---

## Step 1 — Settle the version

If `$ARGUMENTS` carries a strict semver (`1.2.0`, `1.1.1` — no `v`, no suffix), use it.

Otherwise **derive it and say which one you took** — do not ask.

```bash
ls changelog.d/*.md | grep -v README        # the pending fragments
node -p "require('./package.json').version" # the current version
```

### What each digit means

`X.Y.Z` is not three counters. Each digit answers a different question
(specs/hosting/self-update-and-releases.md §3.A rule 2):

| | Meaning | Derived from |
|---|---|---|
| **X** — major | A structural change, or a **contract lost or broken for someone outside this repository**. | **Never derived — the user's explicit call.** |
| **Y** — minor | An **improvement**: a feature, a behaviour change, a migration, a removal nobody outside depends on. | Any `added--`, `changed--`, `removed--` or `migration--` fragment. |
| **Z** — patch | **Bug fixes only.** One non-fix in the lot and it is not a patch. | `fixed--` fragments, and nothing else. |

So: `fixed--` only → bump **Z**. Anything else in the lot → bump **Y**. Never bump **X** on your own.

### The one check the fragment categories cannot make

A category tells you what a change *is*, not who it *breaks*. Before settling on Y, ask whether the
lot removes or reshapes a surface that something outside this repository calls on its own schedule:

- `server/src/routes/public/**` (`/public/v1/…`) — the **WordPress plugin** calls these;
- the **iCal export** feeds — the booking platforms read these;
- `/public/v1/plugin-update` — the plugin's own updater polls it.

If it does, that is an **X**, whatever the fragment says, and X is the user's call: stop and ask via
`AskUserQuestion`.

`/api/**` is *not* such a surface. The client and the server ship in one archive and install
together, so an internal endpoint has no consumer that can lag behind it. The question is never « did
a signature change? » but « who updates on a different schedule than we do? ».

Ask as well when the fragments genuinely contradict the rule — a `fixed--` lot that nonetheless
changes behaviour on existing installations is a Y wearing a Z's clothes.

> **CHECK**: the version is strict semver, strictly greater than the current one, and its digit
> matches the table above.

---

## Step 2 — Pre-flight: the release branch

```bash
git checkout master && git pull
git status --porcelain
```

**Tracked** modifications (`M`, `A`, `D`, `R`) → stop and ask (CLAUDE.md §5.4). Never stash.
**Untracked** files (`??`) do not block a release — the archive is built from a clean CI checkout —
but list them in the final report so they are not forgotten.

Watch for a parallel session: this repository is often open in more than one Claude session, and a
`git checkout` here yanks the branch out from under the other one. If the main checkout is on a
feature branch, or holds tracked changes, it is someone else's session: **do not switch it and do not
ask** — run the whole release in a dedicated worktree instead (the user chose this on 2026-12-04):

```bash
git fetch origin
git worktree add -b release/vX.Y.Z ../worktrees/gf-release-X-Y-Z origin/master
cd ../worktrees/gf-release-X-Y-Z
npm ci && (cd server && npm ci) && (cd client && npm ci)
```

Every later step then runs in that worktree, and step 10
removes it. The E2E run from the sibling repository `guestflow-e2e` (specs/tech/e2e-repository.md), which is pointed at that worktree (step 5c).

Cut the release branch now (in the worktree above it is already cut by `git worktree add -b release/vX.Y.Z`; in the main checkout:
`git checkout -b release/vX.Y.Z`). **No check runs here**: steps 3 to 4b write the release, step 5 opens the PR and runs the pre-flight and the
proof on that tree.

> **CHECK**: up-to-date master, no tracked change, on `release/vX.Y.Z`, and no other `release:` PR open (`gh pr list --state open --search 'release: in:title'` prints nothing; otherwise another release is running: stop and say so).

---

## Step 3 — Changelog and digest (MANDATORY)

The GitHub release body IS the CHANGELOG section, and the operator reads it in the update dialog
before clicking « Installer ». No section, no release.

```bash
node scripts/check-plugin-versions.mjs --core-version X.Y.Z   # must pass: every changed plugin has a fragment
                                                               # or a version already bumped, and every bundled
                                                               # plugin admits X.Y.Z and the SDK (rule 62)
node scripts/build-changelog.mjs                  # preview the pending fragments
node scripts/build-changelog.mjs --release X.Y.Z   # fold them into a dated section
```

The plugins live in their own repositories, at the version `scripts/plugins.lock.json` names (specs/plugins/plugin-repositories.md): run
`node scripts/fetch-plugins.mjs` first. A plugin published since the last release has its lock entry in the release queue (rule 5b): write
each one in `scripts/plugins.lock.json` (version, commit, sha256), then `node scripts/fetch-plugins.mjs` again. The lock joins the release PR. A pull request never edits the version of the SDK
(specs/plugins/release-versions-from-fragments.md rule 5): it adds a
fragment to `versions.d/`, and step 4 writes the versions. If the check above fails (a plugin changed with neither a fragment
nor a new version, which only happens if the gate was bypassed), stop the release and add the fragment in an ordinary PR
first. A « would refuse these bundled plugins at boot » means
the release would switch those plugins off on the instance that installs it (D24): fix their ranges in an
ordinary PR, never in the release PR.

Then do the two pieces of writing this step exists for.

**3a — the sections, in English.** Read what came out and fix it: it is prose for an operator, not a
commit dump. Every bullet says what changed for the user. Fragments are sometimes drafted in French;
translate them, because `## [2.0.0]` onwards is English and a section that mixes the two reads as an
accident. If the section is empty there is nothing to release — stop and say so.

**3b — the digest, in French.** `--release` scaffolds a `### Summary` block holding a TODO. Replace
it (specs/hosting/self-update-and-releases.md rule 20c):

- **French**, unlike the rest of the file — it is the one block written to be read inside the
  application, under the French heading « En bref », by a French operator;
- at most **6 lines**, each at most **160 characters**, each a single sentence;
- one line per thing that changes *for the operator* — not per commit, not per spec;
- a migration that changes behaviour on existing installations earns a line, always;
- the heading stays the English `### Summary`: the parser keys off it.

```bash
node scripts/build-changelog.mjs --check-digest X.Y.Z
```

That command is the same rule the release workflow's `verify` job applies. It failing here means the
release would have failed there.

> **CHECK**: `CHANGELOG.md` has `## [X.Y.Z] - YYYY-MM-DD` opening on a written `### Summary`,
> `--check-digest` passes, and `changelog.d/` holds only `README.md`.

---

## Step 4 — Version bump

The three files must agree, or `verify` fails the release:

- `package.json` (the one the running app reads — the source of truth)
- `server/package.json`
- `client/package.json`

Bump each with `npm version X.Y.Z --no-git-tag-version` run in the repository root, `server/` and `client/`: it
writes the `package.json` version AND the two root `version` fields of that folder's `package-lock.json`
(top level and `packages[""]`), which would otherwise stay on an old number. It installs nothing.

Then the other versions, **from the fragments** (the plan of step 0), after the core bump:

```bash
node scripts/apply-version-fragments.mjs --apply   # add --sdk-version X.0.0 for a major the user decided
```

It prints `wrote <path>` for every file it wrote: step 5 stages exactly those paths, never a hand-written list.

It writes `SDK_VERSION`, the `version`, `sdk` range and `changelog` of every plugin it bumps (their fragment lines, then
« Demande le SDK <new SDK> de GuestFlow. »), renames `"next"` in `coreModuleHistory.json`, and deletes the applied
fragments. Say in the report the connector version the lock names.

**When the SDK moved**, a plugin that calls one of its new entry points must ask for it (specs/plugins/plugin-repositories.md rule 12):

```bash
(cd server && node --require ./src/tests/setup/isolateDefaultDb.js --test src/tests/plugins-sdk-core-module-floor.unit.test.js)
```

For each plugin it names, in its clone (`../plugins/<id>`): a `versions.d/<id>--fixed--sdk-floor.md` holding « - Compatible avec cette version de
GuestFlow. », `node scripts/publish-plugin.mjs prepare <id> --repo <clone>`, commit, push; then its new version and commit in
`scripts/plugins.lock.json`, `node scripts/fetch-plugins.mjs`, and the test again. The lock joins the release PR.

> **CHECK**: `node -p "require('./package.json').version"` and both others print X.Y.Z, `node -p "require('./package-lock.json').version"` (root, `server/`, `client/`) prints it too, `node scripts/check-plugin-versions.mjs --core-version X.Y.Z` still passes, and `versions.d/` holds only `README.md`.

---

## Step 4b — Refresh the architecture snapshot

`docs/architecture/index.html` is the committed release snapshot of the architecture site; it shows the version and date it was built from
(`specs/tech/architecture-docs-site.md` rule 8). Rebuild it AFTER the version bump so the header reads X.Y.Z:

```bash
npm run docs:check && node scripts/architecture/build.mjs --snapshot
```

> **CHECK**: `docs:check` passes and `git diff --stat docs/architecture/index.html` shows the file rebuilt; it is staged in step 5.

---

## Step 5 — Release PR, then the checks, once

**5a — commit and open the PR at once** (it is the lock: from here on nobody else merges into `master`).

```bash
git add package.json server/package.json client/package.json package-lock.json server/package-lock.json client/package-lock.json CHANGELOG.md changelog.d versions.d docs/architecture/index.html scripts/plugins.lock.json
git add <every path printed as `wrote <path>` by step 4's --apply>   # manifests, sdk/version.js, coreModuleHistory.json
git commit -m "release: vX.Y.Z"
git push -u origin release/vX.Y.Z
gh pr create --base master --title "release: vX.Y.Z" --body "..."
```

Stage explicit paths only, never `git add -A` (CLAUDE.md §5.1). The PR body carries what ships and the digest **verbatim as the operator will
read it**; the summary of the checks is added to it when they are done (`gh pr edit <n> --body ...`). `ci lite` goes red on this first SHA (no
proof yet): that is expected, 5c re-runs it.

**5b — the pre-flight, on this tree** — one command that runs, in order, the weekly runs
(specs/tech/ci-lite-local-proof.md rule 22) and the plugin packages as the release's `package` job will judge them
(specs/plugins/plugins-phase-4-registry.md rule 27), and prints one line per step:

```bash
npm run release:preflight X.Y.Z
```

- **Weekly runs**: `unit-tests.yml` (on `master` here) and `e2e.yml` (in `guestflow-e2e`) run on Linux every Monday and nothing else reads
  them; on 2026-12-21 both were red before v4.33.0 was tagged. A red one is explained (`gh run view <id> --log-failed`, targeted; add
  `--repo adn-dev-adrien/guestflow-e2e` for the E2E one), and **fixed through the ordinary cycle when its cause is still there**, before the
  release goes on. Never tag over an unexplained red.
- **Published plugins** (`specs/plugins/plugin-repositories.md` rule 11): a plugin whose `id@version` is in the plugin registry
  ships the published bytes; a red « already published with other content » means a `versions.d/` fragment is missing.
- **Packages**: the plugins' web apps are built, then the packages, then compared with the newest PUBLISHED release below X.Y.Z
  (`node scripts/previous-release.mjs X.Y.Z`; never the newest tag — a failed release leaves a tag with no packages). A `✗` means a
  plugin's built package differs from the one published under the same version: stop, bump its version in an ordinary PR. A published
  package is never reused (release assets are mutable; audit r2 N4). A release without its package set fails the step; only « no
  earlier release » skips the comparison.

> **CHECK**: `npm run release:preflight X.Y.Z` prints `ok` on the plugin packages, and `ok` or `READ` on the two weekly runs, every `READ` having its cause named in the report (fixed, otherwise fixed through the ordinary cycle first).

**5c — the two proofs, once** (the first replaces the bare push of the branch: `verify` pushes it itself when `HEAD` differs from the remote):

```bash
npm run verify
```

It runs the unit suites whole (server, client, guest, studio, control-plane) and their builds, and publishes `local/verify` on the SHA.
Then the E2E, from the sibling repository `guestflow-e2e` (clone it beside the main checkout if it is missing), on the same tree:

```bash
# in a subshell: the next steps run from the release checkout
(cd <guestflow-dev>/guestflow-e2e && git checkout main && git pull && npm ci && npm run release -- --guestflow <this release checkout>)
```

`npm run release` runs smoke, bare install, production build and the plugin removal matrix (specs/plugins/plugin-removal-resilience.md
rule 37) on the checkout's `HEAD`, then publishes `local/e2e` on that SHA, green or red. It needs the checkout clean, pushed, on its
locked plugins and its `.nvmrc` Node. It runs the E2E suites: they need ports 3000/4000. Free them without asking (`npm run stop`), then
**restart `npm run dev` in the background afterwards** if it was running — and say so.

**Any red stops the release.** What is red says where the fix goes (specs/tech/e2e-repository.md rules 12-13):

- **A wrong test** of the E2E or the matrix: fix it in `guestflow-e2e`, merge it on its `main`, then run the same
  `npm run release -- --guestflow <this release checkout>` again on the **same GuestFlow SHA** — `local/verify` stays valid, only the E2E run
  again (add `--redo` to rerun only the red matrix jobs).
- **A real bug** (GuestFlow, or a plugin and its lock entry): a `fix/` branch, `npm run verify`, a PR, green CI, squash-merge (the one merge
  the open release PR allows), `git merge origin/master` into the release branch (step 6's « catch a change » applies to the fragments it
  brings), then 5b and 5c again: the SHA moved, so **both** proofs run again.
- **A failure that is not the code's** (infrastructure, a persistent flake) is reported to the owner instead (the `guestflow-flaky-test`
  skill for a flake). Never skip a red, never rerun « to see » whether it passes, never set it aside for the next release.

A second `npm run verify` after a fix skips the unit steps whose input subtrees did not change, as « proved on … » (`test-suite-diet`
rule 11, `~/.cache/guestflow-verify/steps.json`, 7 days); `--no-cache` forces every step when a cached result is in doubt.

**Those two proofs are what the release reads** (rule 23): the `verify` job of `release.yml` requires `local/verify` and `local/e2e` in
success on the tagged commit, or on this PR's head when both hold the same tree, which a squash merge of an up-to-date branch gives. If
`master` moved while the PR was open and the merge changed the tree, run both again on the merged commit (a detached HEAD on GitHub's SHA
is enough: the proofs are published on the SHA GitHub already knows) before tagging.

The release PR carries three checks, `ci lite`, `local/verify` and `local/e2e` (GitHub lists both statuses); all must be `pass`.
`local/verify` is posted when the proof ends and `ci lite` ran on the first push, without it: once the proof is green on the
same SHA, re-run that failed `ci lite` run (`gh run rerun --failed <run-id>`, CLAUDE.md §5.1 step 7), no new commit. `--watch` returns at
once while a check is not yet reported, so wait for the names to exist first, then for all to pass — a PR you know is red is not ready to
review:

```bash
until gh pr checks <n> --json name -q '.[].name' | grep -qx 'ci lite'; do sleep 5; done
gh pr checks <n> --watch --interval 20
```

Give the user the URL so they can read what is about to ship — for information, not for action: you
merge it yourself at step 6. Say so, and say the release will carry on without them.

> **CHECK**: PR created before any check ran, the pre-flight and the proof run once on its tree, its checks green, URL handed over.

---

## Step 6 — Merge it yourself, green first

CLAUDE.md §5.2 forbids merging PRs. §5.6 carves out exactly one exception, granted 2026-08-22, and
this step is it.

**What the authorisation covers**, and nothing beyond:

- the `release: vX.Y.Z` PR **this run** opened, on its `release/vX.Y.Z` branch,
- containing nothing but the three version bumps (with their lockfile root versions), the changelog fold, the rebuilt `docs/architecture/index.html` snapshot and what `apply-version-fragments.mjs --apply` writes (the manifests of the plugins it bumps, `sdk/version.js`, `coreModuleHistory.json`, `scripts/plugins.lock.json` for the SDK floors and the plugins already published, and the deleted `versions.d/` fragments),
- merged with `--squash`,
- **only once every check reports `pass`**.

Any other PR — including a fix you had to make to unblock this release — follows `CLAUDE.md` §5.1:
its own PR, its own green CI, then its own squash-merge (authorised 2026-11-27). Never fold it into the
release PR.

**Catch a change that reached master during the release.** The open release PR tells the other sessions not to merge; this check is the net
for one that did anyway, and for the fix merges this run made itself. A squash merge takes their commits along without a conflict, and their
`changelog.d/` (and `versions.d/`) fragments with them, unfolded — the tag then fails `verify` (v4.15.0, 2026-12-04: #1203
landed mid-release and forced a fix PR and a new tag). Before merging, list the fragments that
arrived on master after the release branch was cut:

```bash
git fetch origin
BASE="$(git merge-base origin/master origin/release/vX.Y.Z)"
comm -13 <(git ls-tree --name-only "$BASE" changelog.d/ versions.d/ | sort) \
         <(git ls-tree --name-only origin/master changelog.d/ versions.d/ | sort)    # must print nothing
```

If it prints fragments, bring them into the release PR before merging it — never after the tag:

1. `git merge origin/master` on the release branch (an ordinary merge commit; never rebase or force-push).
2. Re-settle the version against the whole lot (step 1): a late `added--`/`changed--` turns a planned Z
   into a Y. If the digit changes, redo steps 3–5 under the new number.
3. Fold each late fragment by hand into the `## [X.Y.Z]` section (English bullet, right category),
   `git rm` it, and give it a digest line if it changes something for the operator (6 lines max).
4. Re-run `node scripts/check-plugin-versions.mjs --core-version X.Y.Z` and `--check-digest X.Y.Z`; a
   late fragment of `versions.d/` (plugin or SDK) means step 4's `--apply` runs again, **from master's
   state, never on top of the first one** (a second pass would leave an unpublished version in a changelog):
   `git checkout origin/master -- versions.d server/src/plugins/sdk/version.js server/src/plugins/sdk/coreModuleHistory.json $(git ls-files 'server/src/plugins/*/manifest.json')`,
   then `--plan`, then `--apply`.
5. Commit, push, wait for the PR's CI, then start this step again from the top.

**Re-read the checks immediately before merging.** A green result from step 5 is a memory, not a
fact: a check can be re-run, a branch can be updated, a required check can be added. Ask again.

```bash
gh pr checks <n> --json name,bucket -q '[.[] | select(.bucket == "pass") | .name] | sort | join(",")'   # must print: ci lite,local/e2e,local/verify
gh pr checks <n> --json bucket -q '[.[] | select(.bucket != "pass")] | length'                         # must print 0
gh pr view <n> --json state,mergeable,mergeStateStatus \
  -q '.state + " " + .mergeable + " " + .mergeStateStatus'                        # OPEN MERGEABLE CLEAN
gh pr merge <n> --squash --delete-branch
```

`--admin` is **forbidden**. It bypasses branch protection, which is to say it bypasses the one
condition this authorisation was given under. A check that is pending, or not reported yet, is not a check that passed: `master` has no
required status check, so a PR whose `ci lite` has not appeared merges with nothing but the statuses. All three names must be listed in `pass`
and the count must be `0`; otherwise wait, and if one is red, stop and tell the user (§11).

If the PR is already `CLOSED` when you get here, the user declined the release: say so and stop.

> **CHECK**: `gh pr view <n> --json state` reads `MERGED`, and every check was `pass` before you
> ran the merge.

---

## Step 7 — Tag the merged commit

```bash
git checkout master && git pull
git log -1 --oneline                          # must be the release commit
node -p "require('./package.json').version"   # must be X.Y.Z
find changelog.d versions.d -name '*.md' ! -iname 'readme.md'   # must print nothing
node scripts/build-changelog.mjs --check-digest X.Y.Z   # must pass
GITHUB_TOKEN="$(gh auth token)" GITHUB_REPOSITORY="$(gh repo view --json nameWithOwner -q .nameWithOwner)" \
  node scripts/check-release-proof.mjs "$(git rev-parse HEAD)"   # must pass, and its `local/e2e` part must say `matrix <n> jobs`: `no matrix` is for an urgent fix only
git tag vX.Y.Z
git push origin vX.Y.Z
```

Verify by **content**, never by ancestry: PRs are squash-merged, so the branch's commits are never
ancestors of master and `git branch --merged` lies (CLAUDE.md §5.5). The version reading X.Y.Z on
master is the proof.

Tag the commit **on master**, never the branch-side commit.

When the commit to tag is not the release PR's own (a fix merged after it), it has no E2E proof: run `npm run verify` and, in
`guestflow-e2e`, `npm run release -- --guestflow <that checkout>` on it first (specs/tech/ci-lite-local-proof.md rules 8 and 23).

The `find`, `--check-digest` and `check-release-proof` lines are the `verify` job's own refusals, run before the tag rather
than after it. If one of the first two fails, something reached master between the step 6 check and the merge: fold
it through an ordinary PR (green CI, squash-merge, CLAUDE.md §5.1), then tag that commit. Never tag a
commit `verify` would refuse — a tag is never moved: the only recovery is a new patch version (step 8).

> **CHECK**: `git ls-remote --tags origin | grep vX.Y.Z` returns the tag.

---

## Step 8 — Watch the release workflow

```bash
gh run list --workflow=Release --limit 3
gh run watch <run-id> --interval 20 --exit-status
gh run view <run-id> --log-failed    # if it fails
```

Job order: `verify` (version, changelog, and the two local proofs) → `package` → `publish` (creates the release as a **draft**: nobody is offered it until step 8b signs and publishes it): about 4 job-minutes, the suites are not replayed.
A `verify` red that says « Pas de preuve local/… » means the tagged commit and its PR head hold different trees, or that proof is missing or red:
run the command it names on the tagged commit, then re-run the failed workflow (`gh run rerun <run-id> --failed`), no new tag.

Recovery when `verify` fails (missing changelog section, missing or over-long digest, version
mismatch): **a tag is never moved or re-pointed** (a force-push, refused by the harness). Fix on master through a normal PR, then release
the next patch version: vX.Y.(Z+1), with the unpublished `## [X.Y.Z]` section renamed to it, the three versions bumped, a new tag.
Nothing was published under the failed tag, so nothing is lost. (The proof-missing case above is the exception: a re-run, no new tag.)

> **CHECK**: the workflow is green and `gh release list --limit 3` shows vX.Y.Z as `Draft`; its assets are the core archive
> `guestflow-X.Y.Z.tar.gz`, `SHA256SUMS`, `guestflow-booking-<v>.zip`, `guestflow-core-kit.tgz` (what the plugins' `npm test` downloads) and
> one `<plugin>-<version>.tgz` package per bundled plugin.

---

## Step 8b — Sign the release (mandatory)

Rule 41 of `specs/hosting/self-update-and-releases.md`. Production verifies signatures (`GUESTFLOW_RELEASE_PUBLIC_KEY`
set since 2026-11-25), so a release without `SHA256SUMS.sig` is **refused at install**
(`SIGNATURE_MISSING`): the workflow therefore leaves it a draft, and only this step publishes it. This step is never skipped.

`GUESTFLOW_RELEASE_SIGNING_KEY` holds the path of the maintainer's private key, kept off GitHub. If it is
unset or the file is not readable, **stop here**: do not guess another path and do not end the release as
done. Report that vX.Y.Z is still a **draft** (not offered to anyone, not installable), and give the user the command to run
themselves once the key is available. When it is set:

```bash
node scripts/sign-release.mjs sign "$GUESTFLOW_RELEASE_SIGNING_KEY" vX.Y.Z
```

The script downloads `SHA256SUMS` and the archive of the draft, refuses to sign unless the sums list the archive's real hash **and** the
`package` job's log of the tag's Release run printed that same hash (it reads the log itself: nothing to compare by eye), prints the sums,
signs them, uploads `SHA256SUMS.sig` and publishes the draft. If it refuses, stop and tell the user — the archive on GitHub is not the one
CI built.

**Once it is published, tag the tests that proved it** (specs/tech/e2e-repository.md rule 14): in `guestflow-e2e`, on the commit its
`local/e2e` description names, `git tag guestflow-vX.Y.Z <commit> && git push origin guestflow-vX.Y.Z`. An urgent fix of this release
is proved from that tag.

> **CHECK**: `gh release view vX.Y.Z` lists `SHA256SUMS.sig` on top of the assets
> of step 7 (archive, `SHA256SUMS`, WordPress zip, core kit, plugin `.tgz` packages), is no longer a draft, and `node scripts/sign-release.mjs`
> printed the sums it signed and « release published ».

---

## Step 9 — Report

```
Release vX.Y.Z publiée :
- https://github.com/adn-dev-adrien/guestFlow/releases/tag/vX.Y.Z
- Archive : guestflow-X.Y.Z.tar.gz (+ SHA256SUMS)
- Plugin WordPress : <version ou « inchangé »>
- E2E et matrice de retrait des plugins : `local/e2e` vert (<n> tests, matrix <n> jobs)

En bref (ce que tu liras dans la fenêtre de mise à jour) :
<the digest, verbatim>

La production ne se met PAS à jour toute seule : l'application proposera la version dans l'heure
(ou tout de suite via Réglages → Système et mises à jour → Vérifier maintenant).
```

Add any migration that changes behaviour on an existing installation, and the untracked files seen
at step 2.

> **CHECK**: the user has the release URL, the digest, and knows the install is theirs to trigger.

---

## Step 9b — Install, then the post-install list

1. **Ask the user to install** vX.Y.Z (Réglages → Système et mises à jour), with `AskUserQuestion`:
   « Installée » (Recommended) / « Plus tard ». Never trigger the install yourself.
2. **Installed** → confirm the running version through the production API (Claude's production
   account), then run every item of *Après installation — Claude* in `release-en-cours.md`, and report
   each one: done / not as expected (with what was seen).
3. **Show the user** their items (*Après installation — Adrien*), verbatim, grouped by PR, in the chat.
4. **Delete** `release-en-cours.md` and its `MEMORY.md` line — the list has been read and acted on.
   A Claude item that failed is not lost with it: it becomes a project memory of its own, or the fix
   it calls for.
5. **Plus tard** → leave `release-en-cours.md` in place and say so; the next session that hears the
   release is installed (or the next release, step 0) picks it up.

---

## Step 10 — Clean up

```bash
git checkout master && git pull
```

The release branch is deleted by GitHub on merge. Restart the dev server if step 5 stopped one. If the
release ran in a worktree, remove it (`git worktree remove <path> && git worktree prune`) from the main
checkout, without switching that checkout's branch.

---

## Urgent fix — the hotfix path

For a fix that cannot wait for a whole release (a guest blocked at payment, the production unusable): **the same skill, a shorter proof**
(loop dec3 release-7, owner decision). It is for an urgent fix only; everything else goes through steps 0-10.

1. **Start from the last published release**, not from `master`: `LAST=$(node scripts/previous-release.mjs)` (never the newest release of `gh release list`: it may be a `plugin-*` one),
   then `git fetch --tags origin && git worktree add -b release/vX.Y.Z ../worktrees/gf-hotfix-X-Y-Z "$LAST"` with `vX.Y.Z` = `LAST` with its
   patch digit raised by one (never a minor: a hotfix is a `fixed--` lot, step 1's table).
   **Stop if the fix touches a plugin whose published version (`git tag --list 'plugin-<id>-v*'`) is above the one `$LAST` ships**: the hotfix would be
   offered as an update without that version's changes. Publish the plugin on its own instead (`scripts/publish-plugin.mjs`).
2. **The fix is merged on `master` first, through the ordinary cycle** (its own branch, PR, green CI, squash-merge; the open-release-PR lock does not
   apply to it, a hotfix PR is not a `release:` one), with its `changelog.d/` and `versions.d/` fragments. Bring it onto the hotfix branch with
   `git cherry-pick -x <squash commit of master>`: nothing else comes along, so what is released is what was last released plus the fix.
3. Steps 3, 4 and 4b run on that branch (fold the fragment into `## [X.Y.Z]`, bump, snapshot), then 5a (commit, push, PR **or** no PR: the tag
   goes on the hotfix commit itself, which is not on `master`; a PR is optional and never merged).
4. **Checks: `npm run release:preflight X.Y.Z`** (weekly runs read, plugin packages), then **`npm run verify -- --base "$LAST"`** (the unit
   proof on the hotfix commit, judged against the release it started from), then the E2E **with the tests of the release it starts from**:
   in `guestflow-e2e`, `git worktree add <dir> "guestflow-$LAST"`, `npm ci` there, and `npm run release -- --no-matrix --guestflow <hotfix
   worktree>` (no removal matrix). `release.yml` is **not modified**: the tag carries the workflow of the release it started from, and its
   `verify` job reads the proofs published on the tagged commit. A `$LAST` older than the move of the E2E (it still holds `e2e/`, and no
   `guestflow-v…` tag exists) is proved by its own tools: follow the skill as that release holds it.
5. Tag the hotfix commit (`node scripts/check-release-proof.mjs "$(git rev-parse HEAD)"` first, step 7), watch the workflow (step 8), sign (step 8b), tag the tests that proved it `guestflow-vX.Y.Z` (step 8b), report (step 9).
6. **Back on `master`**: an ordinary PR adds the `## [X.Y.Z]` section to `CHANGELOG.md`, **deletes the fix's `changelog.d/` and `versions.d/` fragments** (they were folded and applied on the
   hotfix branch) and **carries over the versions the hotfix wrote** (the `wrote <path>` files: plugin manifests, `sdk/version.js`), so the next release neither folds the
   fix a second time nor bumps those versions twice.

> **CHECK**: the hotfix commit descends from `$LAST` and holds only the fix and the release files; `local/verify` and `local/e2e` are green on it; no workflow file changed.

---

## Step 11 — When to stop and ask

Only these. Everything else you decide and report.

| Situation | Why it is not yours to decide |
|---|---|
| A worktree cannot be created for the release (step 2) and the main checkout is busy | Its tracked changes are someone's unfinished work — possibly another session's |
| A red in the pre-flight or in the step-5 proofs that is not the code's (infrastructure, persistent flake) | Not ours to work around; the user chooses to wait or defer |
| The fragments contradict the version rule | A behaviour change hiding in a `fixed--` lot is a judgement call |
| The lot breaks or drops a `/public/v1/**` endpoint, an iCal feed or the plugin contract | That is a major, and a major is never derived |
| The plan prints a `STOP —` (an SDK major) or the user wants a connector major | A major is never derived: it is the user's explicit call |
| The release PR's CI is not green | The merge authorisation is granted on a green CI and on nothing else |
| The release PR was closed before you merged it | The user declined |
| Any PR that is not this run's release PR needs merging | The authorisation is that narrow (CLAUDE.md §5.2) |
| `verify` fails for a reason a normal PR cannot fix | Re-pointing a tag past a structural problem hides it |
| A major version | Always the user's explicit call |
| An urgent fix is asked for, and the lot is not only a fix | The hotfix path is for a `fixed--` lot only; anything else waits for a normal release |
| Another `release:` PR is open when a release starts | One release at a time: the open PR locks `master` |
