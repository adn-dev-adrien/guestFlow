# Releases and production updates

_Moved out of `CLAUDE.md` to keep the always-loaded context small; `CLAUDE.md` keeps the short rule and links here._

Production runs **published releases**, never a branch. The full model lives in
`specs/hosting/self-update-and-releases.md`; the operating rules:

- **`X.Y.Z` has a defined meaning** (`specs/hosting/self-update-and-releases.md` §3.A rule 2), and the skill
  derives the number from it: **X** = a structural change or a contract lost for a consumer outside
  this repository (`/public/v1/**` for the WordPress plugin, the iCal export feeds) — never derived,
  always the user's explicit call; **Y** = an improvement, the ordinary case; **Z** = bug fixes and
  nothing else. A change to `/api/**` is not an X: client and server ship in one archive and install
  together, so no consumer can lag behind them.
- **Claude squash-merges the release PR, and only the release PR** (granted 2026-08-22). The
  authorisation is narrow on purpose: it covers a `release: vX.Y.Z` PR that the release skill itself
  opened in the current run, on a `release/vX.Y.Z` branch, containing nothing but the three version
  bumps, the changelog fold, the rebuilt `docs/architecture/index.html` snapshot (widened 2026-12-14) and the versions `scripts/apply-version-fragments.mjs` writes — plugin manifests, `sdk/version.js`, `coreModuleHistory.json`, the deleted `versions.d/` fragments (widened 2026-12-17). Since 2026-11-27 Claude also squash-merges every other PR on a green CI
  (`CLAUDE.md` §5.1); cutting a release stays the user's decision unless explicitly asked. The
  merge is **squash**, and it happens **only once every check reports `pass`** — re-read immediately
  before merging, never trusted from an earlier look. `--admin` is forbidden: bypassing a pending or
  failing check is exactly what this authorisation is not.
- **The release branch is cut first and its PR locks `master`** (loop dec3 release-3): the branch is cut, the changelog folded and the versions bumped, the PR opened at once, and the package check, `npm run verify` and `npm run release` (in `guestflow-e2e`: E2E and removal matrix) run once, on that tree. While a `release:` PR is open no session merges into `master` (`CLAUDE.md` §5.1 step 7); only a fix the release run itself needs (or a hotfix's fix) is merged. A **hotfix** (an urgent fix) starts from the last published release, runs `release:preflight`, `npm run verify` and the E2E of the release it starts from (tag `guestflow-vX.Y.Z` of that release, `--no-matrix`), and changes no workflow (release-7; the skill's « Urgent fix » chapter).
- **A release is a draft until it is signed** (release-8): `release.yml` creates it with `--draft`, `scripts/sign-release.mjs sign` checks the archive hash against the `package` job's log, signs and publishes it. An unsigned release is never offered to an installation.
- A release is cut with the **`/guestflow-release` skill**: branch → fold `changelog.d/`
  into a `CHANGELOG.md` section → write the operator digest → bump the three `package.json` files → apply `versions.d/` (SDK and plugins still here; the WordPress connector is published from its own repository: `node scripts/apply-version-fragments.mjs --plan` then `--apply`; a pull request never sets those versions, `versions.d/README.md`) →
  `release/vX.Y.Z` PR → Claude squash-merges on a green CI → Claude tags `vX.Y.Z` on `master` →
  `.github/workflows/release.yml` publishes the archive, its `SHA256SUMS` and, one last time (bridge version), the locked WordPress connector. It replays no suite: its `verify` job requires
  two local proofs, `local/verify` (`npm run verify`) and `local/e2e` (`npm run release` in `guestflow-e2e`), each on the tagged commit or on the head of
  its pull request at the same tree, and the skill reads the last weekly `unit-tests.yml` and `e2e.yml` (in `guestflow-e2e`) runs before it tags
  (`specs/tech/ci-lite-local-proof.md` rules 22-23, `specs/tech/e2e-repository.md` rules 9-14). Once published, the `guestflow-e2e` commit that proved it
  is tagged `guestflow-vX.Y.Z`.
  Since 2026-08-22 the skill merges that PR itself once the CI is green, so a release runs end to
  end from a single request; never end a release turn asking to be told the PR was merged.
- **A plugin of `scripts/plugins.lock.json` is ignored by git**: `release.sh` adds its laid files and fails when a catalogue plugin has no manifest.
- **Publishing a moved plugin** (rule 5b): `publish-plugin.mjs prepare|check|publish <id> --repo <clone>`, from the clone's `main`
  and GuestFlow at `origin/master` (`--core-ref <branch>` for the integration branch). The release is `v<version>` in the
  plugin's repository; the lock entry `publish` writes goes in the release queue, never in a pull request of its own: the next release PR carries it.
- **A plugin can be published without a release** (`specs/plugins/plugin-repositories.md`): `publish-plugin.mjs`
  releases `plugin-<id>-v<version>` (never « latest ») and lists it in the signed index of the `plugin-registry` branch.
  A GuestFlow release then **ships the published bytes** of that `id@version` (`build-plugin-packages.mjs --published`),
  and stops when the rebuilt content differs: add a `versions.d/` fragment. To find the last GuestFlow release, use
  `node scripts/previous-release.mjs`, never « the newest release » of `gh release list`.
- **The release notes are mandatory.** The GitHub release body IS the `CHANGELOG.md` section, and
  that section is what the operator reads in the update dialog before clicking "Installer". The
  `verify` job fails the release when it is missing, when the three versions disagree with the tag,
  or when a `changelog.d/` fragment was left unfolded. Never bypass that job.
- **Every section opens with its operator digest** — a `### Summary` block of at most 6 lines of at
  most 160 characters, and it is the *only* thing the update dialog shows; the rest is folded behind
  « Tout le changelog » (`specs/hosting/self-update-and-releases.md` rule 20c). It is written **in French**,
  the single exception to §2 in this repository, because it exists to be read inside the application
  by a French operator. `node scripts/build-changelog.mjs --check-digest X.Y.Z` judges it, and the
  `verify` job runs that same command.
- **Publishing is not deploying.** GuestFlow polls GitHub hourly and offers the version; the
  operator installs it from Réglages → Système et mises à jour. Claude never triggers an install,
  and never SSHes into production to "finish" a release.
- **Never re-introduce a self-hosted CI runner.** The repository is public and the production host
  holds the guest database, the encryption key and the session secret; a runner there is arbitrary
  code execution from GitHub into the LAN. Production makes outbound calls only. Any PR adding
  `runs-on: self-hosted` to this repository is a security regression, whatever it automates.
- **A tag is never moved.** When the `verify` job of a tag fails (missing section or digest, version mismatch), the recovery is the next patch
  version, not a moved tag: fix on `master` through a normal PR, rename the unpublished section, bump, tag vX.Y.(Z+1). §5.2's ban on force-pushing stands.

---
