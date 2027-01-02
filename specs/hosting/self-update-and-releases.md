# Self-update from the app + versioned release pipeline

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/self-update-and-releases` |
| **Created** | 2026-08-20 |
| **Amended** | 2026-08-20 — rules 28 / 30b, after the first real self-update in production |
| **Author** | Adrien |
| **Related PR** | (link once opened) |

> **Reviewed 2026-11-26 (spec reorganization).** §1.1 marked as the historical (pre-2026-08-20) shipping model; `deploy.yml`, the `release` branch and the self-hosted runner are gone (rule 9, `.github/workflows/` holds only e2e, plugin-removal, release, unit-tests).

---

## 1. Context

### 1.1 How GuestFlow shipped before this spec (historical — replaced, see rule 9)

A push on the `release` branch triggers [.github/workflows/deploy.yml](../.github/workflows/deploy.yml),
which runs on a **self-hosted GitHub Actions runner installed on the production VM**
(`<prod-host>`, Proxmox). That single job, executing on the production host, does
everything: build, archive, `pm2 stop`, DB backup, extraction over `~/guestflow/current`,
`npm ci`, native rebuild, migrations, `pm2 start`, and even a `docker exec` into the `<container>`
WordPress container.

### 1.2 Why this has to go

The repository is **public** (`github.com/adn-dev-adrien/guestFlow`). The production machine —
which holds the SQLite database with every guest's personal data, `data/.env.local` with the
AES-256-GCM encryption key and the session secret, the TLS material, and Docker access to the
WordPress container — runs a long-lived agent that **executes code coming from GitHub**, with a
repository-scoped registration token stored on disk.

Consequences:

- Anything that can get a workflow to run on that runner gets **arbitrary code execution inside
  the LAN, as the user that owns the database and the encryption key**. Today the trigger is
  narrow (push on `release` + `workflow_dispatch`, both write-access only), but the blast radius
  of a single mistake — adding a `pull_request` trigger, a `pull_request_target` workflow, a
  compromised GitHub account or a malicious dependency in the build — is total. GitHub's own
  documentation states that self-hosted runners should not be used with public repositories for
  exactly this reason.
- The trust direction is inbound: production trusts GitHub. It should be outbound only.
- Secondary problems: there is **no version notion at all** (`package.json` has said `1.0.0`
  since day one, only `APP_COMMIT_SHA` distinguishes builds), the operator has **no say** in when
  production changes under their feet, and there is **no rollback** other than manually renaming
  a `backup-*` directory over SSH.

### 1.3 Reference implementation

The target design is the one already proven on **sowel** (`sowel-core`), transposed from Docker
Compose to PM2:

| sowel | GuestFlow equivalent |
|---|---|
| specs 055 — versioning + CI/CD | §4.4 release workflow, §3.A rules |
| specs 057 / 060 — self-update + helper container | §4.1 update engine + `apply-update.sh` helper |
| specs 104 — self-update resilience (verify, don't claim success) | rules 24–27 (health-check + auto-rollback) |
| specs 106 / 107 — actionable update pill + changelog link | §6 dashboard alert + release notes in-dialog |
| spec 108 — release notes are mandatory (CI gate) | rule 6 (`verify-release` job) |
| `.claude/skills/sowel-release` | `.claude/skills/guestflow-release` |

Two deliberate divergences from sowel: the release notes are shown **inside the app** (GuestFlow
has no public docs site, and a click-out is a worse experience than reading them in the dialog),
and the update engine **auto-rolls back** on a failed boot (sowel leaves a failed container to the
operator; a PM2 process that fails to boot leaves GuestFlow unreachable, so nobody could click
anything to recover).

---

## 2. Goal

An admin opens GuestFlow, sees that a new version is available with its release notes, and
installs it in one click — backup, download, integrity check, install, restart and rollback on
failure all handled by the app. Production never runs a GitHub agent again: it only fetches
signed-off releases over HTTPS, when the operator asks for it.

---

## 3. Functional rules

### A. Versioning and release pipeline

1. The **single source of truth for the version** is the root `package.json` `version` field.
   `server/package.json` and `client/package.json` carry the same value, bumped together.
2. Versions are `MAJOR.MINOR.PATCH` (no pre-release, no build metadata). Anything else is
   rejected by the tooling and by the update engine. Each digit has a **defined meaning**, and the
   release skill derives the number from it rather than from habit:

   | Digit | Bumped for | Examples |
   |---|---|---|
   | **MAJOR** | A structural change, or the **loss or break of a contract something outside this repository depends on**. | Dropping or renaming a `/public/v1/**` endpoint the WordPress plugin calls; changing the shape of an iCal export feed a booking platform reads; breaking the plugin-update endpoint. |
   | **MINOR** | An **improvement** — the ordinary case. A new feature, a changed behaviour, a schema migration, a removal that costs no outside consumer anything. | Everything 2.1.0 through 2.3.0 shipped. |
   | **PATCH** | **Bug fixes only.** If one item in the lot is not a fix, the release is not a PATCH. | 2.1.1-shaped releases: a wrong total, a log flood, a mislabelled column. |

   What is *not* a MAJOR: a change to `/api/**`. The client and the server ship inside one archive
   and are installed together, so an internal endpoint has no independent consumer to break — which
   is precisely why the externally-consumed surfaces are named explicitly above. The compatibility
   question is « who updates on a different schedule than us? », not « did a signature change? ».

   MAJOR is **never derived**: it is the user's explicit call, because deciding that something is a
   break is a judgement about consumers the repository cannot see.
3. A release is cut through a **`release/vX.Y.Z` branch → PR on `master` → squash-merge by the
   user → tag `vX.Y.Z` pushed on `master`**. The release commit contains: the three version
   bumps + the `CHANGELOG.md` section produced by `node scripts/build-changelog.mjs --release X.Y.Z`
   + the deletion of the consumed `changelog.d/` fragments.
4. Claude never pushes to `master` (CLAUDE.md §5.2). It creates the branch and the PR, and — since
   2026-08-22 — **squash-merges that PR itself once every check reports `pass`**, then pushes the
   tag. A release therefore runs end to end from a single request.

   The authorisation is deliberately narrow: it covers the `release: vX.Y.Z` PR of the run in
   progress, on its `release/vX.Y.Z` branch, carrying nothing but the three version bumps and the
   changelog fold. Every other PR in the repository stays the user's to merge, and `--admin` is
   forbidden — the point of the exception is that the CI gate decides, so bypassing branch
   protection would empty it of its meaning.

   The PR is not ceremony once nobody has to click it: it is what runs the CI on the exact commit
   that will be tagged, and it is the reviewable record of what a version contained. Pushing the
   bump straight to `master` would lose both.
5. Pushing the tag `vX.Y.Z` triggers `.github/workflows/release.yml` on a **GitHub-hosted runner**
   (`ubuntu-latest`). No self-hosted runner is involved in any workflow.
6. The workflow **refuses to publish** (before building anything) when:
   - the tag does not match the root `package.json` version, or the three `package.json` versions
     disagree;
   - `CHANGELOG.md` has no `## [X.Y.Z] - YYYY-MM-DD` section;
   - `changelog.d/` still contains fragments (they must have been folded into the section);
   - that section carries no written `### Summary` block — the operator digest of rule 20c. The job
     runs `node scripts/build-changelog.mjs --check-digest X.Y.Z`, so the rule has one implementation
     shared by the workflow, the skill and the unit tests.
7. On success the workflow publishes a **GitHub Release** `vX.Y.Z` whose body is the CHANGELOG
   section for that version, with these assets:
   - `guestflow-X.Y.Z.tar.gz` — the deployable archive (server sources + built client + root
     `package.json`), no `node_modules`, no database, no uploads;
   - `SHA256SUMS` — the SHA-256 of every other asset, one per line;
   - `guestflow-booking-<pluginVersion>.zip` — the WordPress plugin
     (see [wordpress-plugin-self-update.md](https://github.com/adn-dev-adrien/guestflow-wordpress/blob/main/specs/site/wordpress-plugin-self-update.md)).
8. The full test suite (server `node --test`, client Vitest, client build, Playwright E2E) runs in
   the release workflow before packaging. A red suite blocks the release — this archive installs
   itself in production, it does not get a lighter gate than a PR.
9. `.github/workflows/deploy.yml`, the permanent `release` branch and the self-hosted runner are
   **removed**. `release.sh` stays, as the archive builder called by the release workflow, and
   produces a `.tar.gz` instead of a `.zip`.
10. A **`/guestflow-release` Claude skill** drives the whole thing (pre-flight checks, changelog
    fold, version bumps, branch, PR, tag, CI monitoring, verification) — the transposition of
    `.claude/skills/sowel-release`.

### B. Detection

11. The server exposes its running version, read once at boot from the deployed root
    `package.json`. It falls back to `0.0.0-dev` when the file is missing (dev tree).
12. The server polls `https://api.github.com/repos/adn-dev-adrien/guestFlow/releases`
    **60 s after boot and every hour**, unauthenticated (public repo, 60 req/h/IP is ample).
12b. That single call reads the **release list**, not only the newest release, because the offer has
    to cover the versions the operator skipped (rule 20d). The window is the API's first page,
    `?per_page=30`; drafts and pre-releases are ignored. The **target** is what `/releases/latest`
    used to return — the newest remaining release, and only if it carries its archive *and* its
    `SHA256SUMS`. A newest release with broken assets still offers nothing, exactly as before: the
    updater never falls back to advertising an older version. The other releases are kept for their
    **notes only**, so a missing asset on an intermediate version costs its changelog nothing.
13. A release is "newer" only if its version compares strictly greater, component by component.
    A rolled-back or malformed remote version never advertises an update.
14. Failures (offline, rate limit, malformed payload) are logged at debug level, keep the last
    known result, and never surface an error to the user.
15. An admin can force a check from the UI. That endpoint is throttled to **1 call / 10 s**.
16. The detection result is persisted (settings keys) so a restart does not lose it and the
    dashboard has something to show before the first poll of the new process.

### C. What the operator sees and decides

17. **Nothing is ever installed automatically.** The update only ever starts on an explicit admin
    click, confirmed in a dialog.
18. The update is offered to **admins only**. Other roles never see the alert, the settings
    section, or the endpoints (403).
19. The offer shows: current version → target version, publication date, and the **release notes
    of the target version**, rendered inside the app.
20. "Plus tard" dismisses the offer **for that version only**; the alert comes back when a newer
    version appears. The dismissal is stored server-side (it is an operator decision, not a
    browser preference).
20b. The **installed version is displayed permanently in the top bar**, on every page, and an update
    **pill** appears beside it as soon as a newer release exists — opening the same release-notes
    dialog. The pill is tinted and carries a count (`HeaderPill`), not a bare icon button: an
    icon-only control in a white bar is found only by an operator already looking for it, which is
    the opposite of what an offer in the shell of every page is for. The pill deliberately
    **ignores the rule-20 dismissal**: "Plus tard" is about not being nagged on the dashboard, not
    about losing the way back to the notes. It does step aside while an update is running, since the
    progress overlay already owns the screen. Non-admins see no version at all — the running version
    stays behind the admin gate for the same reason rule 30 keeps it out of the public probe.
20d. **The offer covers every version between the installed one and the target, not just the target.**
    Rule 19 shows "the release notes of the target version", which is the whole story only when no
    release was skipped. An operator who postponed once, or whose host was offline for a day, jumps
    2.1.0 → 2.3.0 and is never told, anywhere in the application, what 2.2.0 changed — those notes
    exist on GitHub and nowhere the operator will look. The dialog therefore lists **every published
    version strictly newer than the installed one and not newer than the target**, newest first,
    each with its own digest. There is no cap: six lines per version is a price worth paying to
    know what is about to be installed. The set is bounded only by the poll's fetch window
    (rule 12b); when the window does not reach back to the installed version, the dialog says so
    rather than presenting a partial list as complete.

### D. Update engine — staging phase (application still serving)

21. Pre-flight, all must pass or the update is refused with an explicit French message:
    admin role; no update already running; self-update supported by the layout
    (`~/guestflow/current` is a symlink, `ecosystem.config.js` present, `pm2` resolvable);
    at least **2 GB** free on the deployment filesystem; and at least **512 MB of available
    memory** — `MemAvailable + SwapFree` read from `/proc/meminfo`, not `os.freemem()`, which
    ignores reclaimable page cache. Off Linux the memory check is skipped rather than guessed.

21bis. **Why memory is a pre-flight and not a surprise.** On 2026-08-28 an update died three times on
    a 648 MB VM with no swap: `npm ci` peaked at ~330 MB of anonymous RSS and the OOM killer took it.
    The 512 MB floor is that peak plus room for the running application. A host below it is now told
    « Mémoire insuffisante (N Mo disponibles, 512 Mo requis). Ajoutez du swap ou de la RAM. »
    instead of watching the install die without a reason.

21ter. **The update log is created by the API call, not by the helper.** Its header records the
    versions, the start time, and the free memory and disk the pre-flight measured. Staging failures
    never reach the helper, so a log opened later does not exist when it is most needed: before this
    rule the operator was told « Voir le journal de mise à jour » about a file that had never been
    created. Writing it is best-effort — a log that cannot be written never aborts an update.

21quater. **A staging failure keeps its cause.** The declared codes encode their detail after a colon
    (`ARCHIVE_ABSOLUTE_MEMBER:<name>`), so the prefix is the code — **but only when it is one of the
    declared codes**. Splitting unconditionally turned `Command failed: npm ci …` into the code
    « Command failed » and discarded the rest, which is what made the 2026-08-28 outage opaque. An
    unrecognised failure is reported as `STAGING_FAILED`, its first line (capped at 300 characters)
    is shown to the operator, and its full message and `stderr` go to the log.
22. Download: only from `https://api.github.com/repos/adn-dev-adrien/guestFlow/…` and the GitHub
    release-asset hosts it redirects to (`objects.githubusercontent.com`, `release-assets.githubusercontent.com`).
    Any other final host aborts the update. Hard size cap of **200 MB**.
23. Integrity: the archive's SHA-256 must equal the value published in the release's `SHA256SUMS`
    asset. A mismatch aborts before anything is extracted, and the partial download is deleted.
24. Extraction into `releases/X.Y.Z.partial/`, rejecting any member with an absolute path or a
    `..` segment, then a **layout assertion** (`server/src/index.js`, `client/build/index.html`,
    root `package.json` whose version equals the target).
25. Install: `npm ci --omit=dev` then a **forced from-source rebuild of `better-sqlite3`**, then a
    load smoke-test (`require('better-sqlite3')`). This is the exact ABI foot-gun that has already
    taken production down; it must fail here, while the current version is still serving, and
    never after the swap.
25b. **Wire the release to what must outlive it.** A release archive is code only, so three paths
    inside the extracted `server/` become links into the persistent locations before the tree can
    ever be booted: `.env.local` → `data/.env.local`, `uploads/` → `data/uploads/`, and `certs/` →
    `<root>/certs` when the host keeps any. Losing the first is the quietest failure this engine
    could produce: the new version boots perfectly, generates a fresh session secret and a fresh AES
    key, logs everyone out and can no longer decrypt the Google, SMTP, Qonto and Météo-France
    credentials stored at rest — while every health check passes and nothing rolls back. Files the
    archive did ship at those paths are folded into the persistent copy rather than deleted, and the
    persistent copy wins on conflict.
26. Backup: a **WAL-safe** snapshot of the database (better-sqlite3's `backup()` API, not a file
    copy — a `cp` silently loses everything still sitting in the `-wal` file, as observed
    2026-08-19) into `data/backups/guestflow-pre-vX.Y.Z-<timestamp>.db`. A failed backup aborts
    the update. Rotation keeps the **5 most recent** backups, ordered by the trailing timestamp,
    never by the version in the name (`4.30.10` sorts below `4.30.5` as a string).
27. Only when all of the above succeeded is the staging directory renamed to `releases/X.Y.Z/`
    and the detached helper spawned.

### E. Update engine — swap phase (helper, survives the restart)

28. The swap is performed by a **child process that has left the application's process tree**, so
    it outlives the PM2 restart it triggers. This is the PM2 transposition of sowel's helper
    container (sowel spec 060 FR1: a process cannot orchestrate its own replacement).

    A new *session* is not enough, and assuming it was cost the first real update in production
    (2026-08-20, 2.0.0 → 2.1.0). PM2 stops a process with `treekill` — its default — which walks the
    **descendants** of the process it is killing, by PPID, and signals every one of them. Node's
    `detached: true` calls `setsid(2)`: it changes the session and the process group, and leaves the
    parent alone. The helper was therefore still a child of the application PM2 was restarting, and
    was killed in the middle of the restart it had just requested — its log stopping mid-sentence at
    `[PM2] Applying action restartProcessId`.

    The helper is therefore launched through **`setsid --fork`**: `setsid` forks, the intermediate
    process exits immediately, and the shell running the swap is re-parented to PID 1 before PM2
    ever enumerates the tree. `--fork` is not optional — without it `setsid` only forks when it
    already leads its process group, and the whole rollback path would rest on that coincidence.
    Hosts with no `setsid` (util-linux; a macOS dev machine has none) fall back to the plain
    detached spawn, which is degraded but no worse than the previous behaviour. The command is still
    built as an argv array, never a shell string.
29. The helper, in order: repoint `current` → `releases/X.Y.Z` (atomic `ln -sfn`), restart the app
    (`pm2 startOrRestart ecosystem.config.js --update-env`), then **verify**.
    Once a version is verified — the target, or the previous one after a rollback — the helper runs `pm2 save`: at a
    reboot PM2 replays its saved list and never reads `ecosystem.config.js`. A failed save is logged and does not fail
    the update. Added 2026-12-31: a kernel update rebooted production, which came back with the environment of 25/11,
    without the plugin registry nor the `Secure` cookie. An `ecosystem.config.js` edited by hand is followed by
    `pm2 startOrRestart ecosystem.config.js --update-env && pm2 save`.
30. Verification succeeds when, within **120 s**, the existing public probe `GET /api/version`
    answers 200 **and** `data/runtime-state.json` reports the target version as running. A "done"
    status is never written on the strength of the restart command returning 0 (sowel spec 104's
    lesson). No new public endpoint is added, and the running version stays behind authentication:
    the liveness probe says "alive", the version file says "which one", and only the second is
    sensitive.
    The probe targets the loopback listener with **the scheme the listener actually speaks**
    (`listenerUsesTls()` in `utils/securityConfig.js`, the same function the boot uses): HTTPS only
    when `HTTPS_ENABLED=true` **and** TLS does not end at a proxy. With `GUESTFLOW_TLS_UPSTREAM=1`
    (Caddy terminates TLS, the session cookie stays `Secure`) the probe is plain HTTP. Added
    2026-11-30: production switched to that setting and every update to 4.11.0 was rolled back
    because the probe spoke HTTPS to a plain-HTTP listener. The version that *performs* an update
    builds the probe, so the first install of a release carrying this fix is done by hand.
30b. **The application concludes what the helper could not.** A killed helper leaves the status on
    a non-terminal phase, and a non-terminal phase is exactly what the client overlay waits on —
    it never stops spinning, and reloading the page brings it straight back, because nothing in the
    UI can outvote the status file. So at boot, when the status sits on `swapping` or `restarting`,
    the version that actually came up settles the run: the **target** version with no error recorded
    means the swap succeeded (`done`); the version we were coming **from**, with a failure already
    written by the helper, means the rollback succeeded (`rolled_back`). Anything else — a staging
    phase, a terminal phase, the old version back with no failure recorded (the helper may simply
    still be working) — is left untouched. This is a safety net, not a replacement for rule 28: only
    the helper can *perform* a rollback, so a helper that cannot survive is still a broken rollback.

    When the helper *did* survive, both write the same verdict and the run keeps a single history
    line. The one visible seam is a helper that outlives us and then judges the new version
    unhealthy: the boot has already published `done`, so the operator may see the update close
    before the rollback restarts the app. The history is corrected when it does — the run's line is
    replaced, never doubled (§5). The boot's verdict carries `concludedBy: 'boot'` (the helper's own write
    drops it), so a step that must wait for the helper's verification can tell the two apart (rule 57).

    > **Approved 2026-11-30 (Adrien; mock-up `docs/specs/2026-11-30-self-update-failure-visible.html`).**
    > That seam is closed: on 2026-11-30 it showed « terminé » twice for a 4.11.0 that the helper rolled back
    > two minutes later, silently. The helper writes its own PID (`helperPid`) into every status it writes,
    > and the boot concludes **only when that process is gone** (`process.kill(pid, 0)` fails). While it is
    > alive the boot writes nothing and the helper alone gives the verdict; after the restart it writes the
    > new phase `confirming` (« Vérification que la X.Y.Z répond… (jusqu'à 2 min) »), and `rolling_back`
    > while it restores the previous release.
    > A helper is « still at work » only if `kill(pid, 0)` succeeds **and** the status was rewritten less than
    > 10 min ago (`HELPER_SILENCE_MS`: it never stays silent longer than its 120 s probe plus a restart).
    > EPERM counts as gone: the helper runs as the application's user, so EPERM is a reused PID. The same
    > conclusion is replayed on every status/version read (`settleTerminal`), so a helper that dies after the
    > boot is still concluded. While it is at work the boot keeps the update lock (no second run can start
    > and be overwritten by the first run's verdict); the lock goes with the verdict. `confirming` and
    > `rolling_back` count as in flight for rule 57 (`utils/updateVerification.js`): T10 waits through them.

30c. **(Approved 2026-11-30.) A failed or rolled-back update stays visible until it is read.** The overlay
    is not enough: the operator may have closed the page. A home subject `update-failed` (rank above
    `update-available`, which it replaces for that version) words the failure from the server — title
    « Mise à jour X.Y.Z annulée », detail = the reason + « La A.B.C a repris ; rien n'est perdu » — with
    « Voir le journal » (primary, the log tail inline), « Réessayer la X.Y.Z » and « J'ai compris »
    (a run that failed before any swap reads « Mise à jour X.Y.Z échouée » + « La A.B.C reste installée ;
    rien n'a été modifié » ; « Réessayer » is offered only while X.Y.Z is still the version on offer, its
    label worded by the server as `lastFailure.retryLabel`)
    (`POST /api/system/update/acknowledge`, stores the acknowledged run). Réglages › Système shows the
    badge « Dernière mise à jour annulée » meanwhile. It goes away on « J'ai compris » or on the next
    successful install. Mock-up choices settled by Adrien on 2026-11-30: Q1 home card + Réglages badge (not
    a banner on every page, not Réglages only); Q2 gone on « J'ai compris » **or** on the next successful install;
    Q3 « Voir le journal » is the primary action, « Réessayer » secondary.

30d. **(Approved 2026-11-30.) A rollback the running application proves is never reported as failed.**
    When the status says `failed` / `ROLLBACK_FAILED` but the process answering is the `fromVersion`, the
    status endpoint reports `rolled_back` with the original cause: the rollback worked, only its probe
    did not. On 2026-11-30 the screen would have said « l'application peut être arrêtée » while 4.10.1
    was serving.

31. On verification failure the helper **rolls back**: `current` → previous release, restart, wait
    for health again, and record the status `rolled_back` with the last 50 log lines. The database
    is **not** auto-restored — migrations are additive-only (CLAUDE.md §8), so the previous code
    runs fine against the migrated schema, and auto-restoring would destroy every write made since
    the backup. The backup stays on disk for a manual restore. (That premise was not true of the
    payment-link rename until 2026-10-28; rule 39 makes it true and keeps it so.)
32. The helper writes every transition to `data/update-status.json` (survives the restart, read
    back by the new process) and a full log to `logs/update-X.Y.Z-<timestamp>.log`.
33. After a successful update, the helper prunes old releases, keeping the **3 most recent**
    (current + two rollback targets).
34. Database migrations are **not** a helper step: `database.js` runs them at boot as it does
    today. A failing migration therefore fails the boot, which triggers the rollback of rule 31.
35. The update logic that runs is the one shipped in the **currently installed** version, not the
    downloaded one. Improvements to the engine take effect on the update *after* the one that
    ships them.

### F. Concurrency, observability

36. A lock file `data/update.lock` (pid + target version + timestamp) plus an in-memory flag make a
    second concurrent update return **409**. A lock older than 30 min is considered stale and
    ignored (the process that took it is long gone).
37. The status endpoint reports a phase from: `idle`, `checking`, `downloading`, `verifying`,
    `extracting`, `installing`, `backup`, `swapping`, `restarting`, `done`, `failed`,
    `rolled_back`, plus a French human-readable label, the target version, and — on failure — the
    error and the log tail.
38. The last 5 update outcomes are kept and shown in the settings section (version, date, result).
39. **A migration only adds (2026-10-28, database audit).** Rule 31 restores no database, so the release
    it rolls back to must run on the migrated schema: a migration may add tables and columns, never
    rename or drop one the previous release reads. `payment_links.qontoPaymentLinkId` / `qontoPaymentId`
    had been renamed to `providerLinkId` / `providerPaymentId`, which broke every payment-link path of
    v3.18 after a rollback (no cancellation, no webhook booking, no poll). They are now twin columns:
    both exist, `syncLegacyQontoColumns` keeps each pair equal in both directions (triggers, re-created
    after every rebuild of the table) and copies at boot the rows the previous release wrote. The legacy
    names stay for at least one release after the last release that reads them. A test
    (`rollback-additive-schema.unit.test.js`) fails when any column of the v3.18.0 schema
    (`fixtures/rollback-floor-v3.18.0-schema.json`) disappears from a current install: when a release
    ships, the floor moves to that release's schema. The core floor covers the **core tables**; the tables
    a plugin owns have their own floor (rule 44). When one
    UPDATE changes both names of a pair the neutral column wins. **Accepted exception:** the boot move
    of property documents out of `/uploads` (settings-rationalization.md rule 32) rewrites
    `documents.filePath` and unlinks the source file, which v3.18 cannot follow; the production instance
    holds no document. An instance that does rolls back in **two** steps, not one (amended 2026-10-29,
    round-2 audit: restoring the backup alone leaves every row pointing at `/uploads/<name>` while the
    file is gone): restore the pre-update database backup **and** move `data/private-documents/*` back into
    `data/uploads/` (same file names; an aliased `<id>-<name>` file goes back under the name its row held
    in the backup). Nothing does this automatically: rule 31 restores no database, so no code path
    performs the file move, and a roll-forward repairs the row again because the boot move recognises a
    file already in place.
    **Accepted exception (2026-11-03, audit R21):** `non_card_served_persons_v1` adds only a column, so the floor stays
    green, but it and every line the code writes since store a typed count with `quantity = 1`. An engine below v3.20.0
    ignores `cardPersons` on a non-card line and knows no `cardNights`, so after a rollback below v3.20.0 a typed line
    re-bills the whole party or the whole stay **at its next save**; on a copy of production under v3.19.0, a line of 1
    unit at 8 € became 4 units at 32 €. Nothing moves until that save. Documentation only: storing a base quantity again
    is what specs/options/non-card-option-served-persons.md removes (its §5). After such a rollback, restore the pre-update
    backup, or review the typed lines before saving their fiches. On a roll-forward the migration's flag is already set:
    a line typed during the window keeps its decimal base and reads as what it bills until it is retyped.
    **Reading of 2026-11-05 (audit R22):** `complementPaidSplit`, `removedLineContribs` and their trigger are additive and
    nullable, and no retained release reads them or writes against them, so the floor stays green. After a rollback the
    entries read live again, as they did: a complement or a removed line can move in the journal at the next save, and a stay
    that rose after payment no longer claims the growth. Roll-forward: what was stamped is read again; a complement collected
    during the window has no split and reads live. Accounting-export 1.0.26 keeps its floors (`guestflow >=3.18.0`,
    `sdk ^2.19.0`): it asks no new core module, and reads the columns behind `hasReservationColumn`.
    **Accepted exception (2026-11-09, audit R34-DB-L1):** `payment_settlements`, `payment_tenders` and the four
    `reservations.split*` aggregates are additive (specs/payments/mixed-method-payments.md §5), so the floor stays green. A release
    below them knows no settlement: during the rollback window it counts a bucket paid with several methods whole (its
    caisse-interne share and its reste à percevoir on the books), and its « Annuler l'encaissement » writes the paid flag
    alone, leaving the settlement and its aggregates behind. Roll-forward: every boot runs `paymentSettlementsModel.syncAll()`
    before the server answers (mixed-method-payments rule 48), which drops such a settlement and refreshes the aggregates.
    **Accepted exception (2026-11-09, audit R35-DB-L1):** the `resource_bookings_v2` / `_v3` columns of `hourly-resources`
    (payment, invoice, frozen VAT rate) are additive and nullable, so the floor stays green. A release below 1.4.0 knows only
    the `paid` flag: its untick writes `paid = 0` and leaves `paidAt` and the tender lines behind, and it can edit or delete
    an invoiced booking (it has no freeze). Roll-forward: `paid` is the truth of a payment (resource-booking-pricing rule
    37) — such a booking reads unpaid and leaves the journal; an invoiced booking edited during the window keeps its Qonto
    invoice, to be corrected in Qonto by hand.
    **Accepted exception (2026-11-10, audit R36-DB-L3):** `payment_links.basketJson` (guest-app card orders, #1001) is
    additive, so the floor stays green. A release before it reads a paid basket link (`type = 'complement'`) as an
    ordinary complement link and its payment effect does nothing, with no alert: a card order paid inside its 30-minute
    window while a rollback is live leaves its link `paid` and, after the roll-forward, the order is expired by
    `expireDue` with no settled note. Rare (a rollback during an order's window); the operator finds the payment in Qonto
    and settles the note by hand. Documentation only.
    **Reading of 2026-11-11 (shadow trial of 4.0.0) — fixed, not accepted:** the dormant `support@guestflow.invalid` admin
    seeded by 4.0.0 (`isSupportAccount = 1`, inactive, hosting-h2-account-security.md rule 21) was listed and reactivable in
    v3.21.0 after a code rollback, which knows no such flag. The row is now inert in the database itself: the trigger
    `users_support_account_inert` refuses (`SUPPORT_ACCOUNT_LOCKED`) any `UPDATE` of a flagged row that changes
    `isActive`, `passwordHash` or the flag, whichever release issues it, so v3.21.0's « Réactiver » and password
    reset fail instead of opening an admin account. Triggers live in the database file, so they hold after a rollback.
    Test: `support-account-inert-in-database.unit.test.js`.
    > _Amended 2026-12-18 (specs/tech/prune-run-migrations.md rules 15-16bis)._ One drop is allowed: the 56 `app_settings`
    > columns the plugins moved to their own settings. It runs only once the helper has verified the release and raises
    > the schema floor in the same transaction, so no rollback and no later install lands an older release on the
    > database without them. The guard lists them by name; any other column still fails it.
    > _Amended 2026-12-20 (specs/settings/settings-fewer-fields.md rule 24)._ Five more columns nobody reads follow the same
    > path, dropped in one transaction (`app_settings.poolSeasonStart`, `app_settings.poolSeasonEnd`, `properties.hasFilterCoffeeMaker`,
    > `properties.hasWifi`, `resources.hourlyDegressiveTiers`); the guard is the test `rollback-additive-schema.unit.test.js`, which lists
    > them from `settingsFewerFieldsMigration.js`. The columns `properties.cleaningIncluded`, `towelsProvided`, `bedLinenProvided` and
    > `resources.minimumUsageMinutes` are not dropped in this release.
40. **A release's install runs no script and starts from a trusted lockfile** (audit 2026-10-28, H1).
    Before any `npm` runs, `server/package-lock.json` must exist and every entry must resolve from
    `https://registry.npmjs.org/` with an `integrity` hash: a git, file, link or http dependency, another
    host, or a missing hash refuses the release (`LOCKFILE_UNTRUSTED`); no entry is exempt, an `inBundle`
    one included (it would otherwise let a git dependency's `prepare` run). A release carrying `server/npm-shrinkwrap.json` (npm would use it instead of the checked
    lockfile) or an `.npmrc` in `server/` or at the release root (it could re-enable scripts or change the
    registry) is refused the same way, as is a release that ships its own `.install-home` (the throw-away `HOME`, where
    npm reads the user `.npmrc`); the install deletes and recreates that directory empty before npm runs. That closes what `--ignore-scripts`
    leaves open — a git dependency's `prepare`, and a look-alike package named `sharp` or `better-sqlite3`.
    The install is then `npm ci --omit=dev --ignore-scripts` with a minimal environment: `PATH`, the proxy
    variables (`HTTPS_PROXY`, `HTTP_PROXY`, `NO_PROXY`, `NODE_EXTRA_CA_CERTS`), a throw-away `HOME` inside the
    release and an npm cache next to the releases directory (warm across updates); no `CP_*`/`GUESTFLOW_*`
    variable is inherited. No lifecycle script runs and no rebuild is attempted: `better-sqlite3` ships
    N-API prebuilds and `sharp` its prebuilt optional packages, and a final `require('better-sqlite3')`
    proves the module loads. Both the self-update and the fleet console (which holds the licence key) use
    this one function. **What is guaranteed**: no install-time code of the release or of a dependency runs,
    subject to rule 46 (workspaces, aliases).
    **What is not** (rewritten 2026-10-29, audit r2 N1): this is not isolation. The install and the final
    `require('better-sqlite3')` run as the installer's own unix user, and on the console every release is
    **trusted code run as the fleet's root identity**: the console itself executes the release's
    `create-first-admin.js` (for a new customer and for the boot probe) and `switch-plugin-package.js` (on
    every plugin push) under its own uid, and bootstrap makes `console/env` — which holds
    `CP_LICENCE_PRIVATE_KEY`, `CP_REGISTRY_PRIVATE_KEY`, the session and proxy secrets — readable by that
    uid. A separate install user (`gf-build`) would therefore close nothing: the release's code runs under
    the console's uid right afterwards. **Release signing (rule 41) is the only barrier** between a
    published GitHub release and the licence key; rule 47 makes its absence loud. Isolating the three
    script call sites behind a root wrapper is the alternative, and is not done.
41. **Optional release signature** (audit 2026-10-28, H1). When `GUESTFLOW_RELEASE_PUBLIC_KEY` (base64 DER
    SPKI Ed25519) is configured on the installer, the release must carry a `SHA256SUMS.sig` asset — the
    base64 Ed25519 signature of the exact `SHA256SUMS` bytes — and an unsigned release, a signature that
    does not verify or an unreadable key is refused (`SIGNATURE_MISSING`, `SIGNATURE_INVALID`,
    `SIGNATURE_KEY_INVALID`) before the archive is trusted. With no key configured nothing changes. The
    signing key is held by the maintainer, never by GitHub: after the release workflow has published,
    `node scripts/sign-release.mjs sign <private-key-file> vX.Y.Z` signs the published `SHA256SUMS` and
    uploads `SHA256SUMS.sig` after checking that the sums list the downloaded archive's real hash and
    printing them for comparison with the CI log; `keygen <private-key-file>` creates the key pair and
    prints the public key to configure. The `/guestflow-release` skill runs that signing (step 8b) with the key at
    `GUESTFLOW_RELEASE_SIGNING_KEY`. Since 2026-11-25 production has the public key configured, so step 8b is
    mandatory: without a readable key the skill stops and reports the release as published but not
    installable, instead of skipping the signature silently as it did before. The key must be Ed25519 and the signature is checked over the
    raw bytes of `SHA256SUMS`. The check sits in the only two install paths (`stageRelease` for a space,
    `releases.install` for the console); a version already installed is not re-verified. Once the key is
    configured a release is not installable until it has been signed.
42. **The archive is built from tracked files, and refused if it carries a secret** (2026-10-28 audit).
    `release.sh` copies `server/` from `git ls-files`, never from the working directory, and no longer
    copies `server/uploads`: a developer's checkout holds untracked secrets (`server/.env.local`, the
    database and its WAL, `licence.jws`, TLS keys, uploaded photos) that a manual run would have shipped.
    `scripts/check-release-tree.mjs` then scans the staging tree and fails the script before `tar` when it
    finds a `.env*` (but `.env.example`), a database file, `licence.jws`, a key / certificate, `update-state.json`,
    a log, any file under `uploads/` other than `.gitkeep` (a README there is refused too), or any `node_modules`
    directory (2026-10-29, review of PR #855: the installer refuses such an archive, rule 46, and CI must fail first).
43. **A rollback does not queue the installment request (2026-10-29, round-2 audit).** v3.18.0's
    `emailLogModel.listPending` excludes only its own five event keys and lists any enabled manual template
    whose anchor is `start`; the `installment_request` row, seeded at the first boot of the new release,
    would have appeared as a pending email for every arriving stay, and sending it would have mailed an
    installment request with every placeholder empty. The template is therefore seeded with the anchor
    `installmentDueDate`, which v3.18.0 ignores (inte's own installment branch of the queue never reads
    `anchor`: it selects by `stableKey`), and the one-shot migration `installment_template_anchor_v1`
    (`migrations/migrateInstallmentTemplateAnchor.js`) moves an existing row off `start`, writing only when the
    value differs. The anchor is not editable: `templateWhen` keeps the fixed sentence of the key. The same
    class — template content a rolled-back release would mail broken — is handled for the link's validity
    sentence by rule 53.
    Reading of 2026-11-01 (audit R11 console N1): `dates_unavailable_notice` repeated the defect (seeded on `start`,
    offered by v3.19.0's queue for every stay on its arrival day). It is seeded on the anchor `datesTaken`, and the
    one-shot migration `dates_unavailable_notice_anchor_v1` (`migrations/migrateDatesUnavailableNoticeAnchor.js`) moves an
    existing row, writing only when the value differs. A generic guard now covers the class
    (`tests/event-templates-rollback-anchor.unit.test.js`, the floor's queue in `tests/rollbackFloorQueue.js`). The
    five keys every retained release excludes by name keep their `start` anchor: each of the four UNION branches of
    `listPending` (`start`, `validUntil`, `depositDueDate`, `balanceDueDate`) of v3.15.1 to v3.19.0 excludes the same
    five by name, so no rollback target of rule 33's retention ever queues them, and moving them would only add a
    migration.
    Reading of 2026-11-01 (review of #915, finding 3): the guard is driven by the default templates, not by the event
    lists. Every default template absent from a frozen copy of the floor's own keys (`FLOOR_TEMPLATE_KEYS`, the
    `DEFAULT_TEMPLATES` of v3.19.0) is new to the floor and must be seeded manual on an anchor its queue never matches,
    or be declared safe for the floor in the suite with the reason (none today). A future date-driven template — a
    new reminder on `start`, or one with no anchor — fails there as an event template does.
44. **The plugin-owned tables have a floor too (2026-10-29, round-2 audit).** Rule 39's floor covered the
    core tables only, so a plugin migration renaming or dropping a column of its own table would have gone
    unseen. `fixtures/rollback-floor-v3.18.0-plugin-tables.json` lists the 16 tables the v3.18.0 plugins own
    (columns read from a database booted by v3.18.0); `rollback-plugin-tables-floor.unit.test.js` runs every
    bundled plugin's migrations on a current install and fails when a column of that floor is missing. A
    plugin table born after v3.18.0 is outside it. The floor moves with the core one when a release ships.
45. **Qonto tokens after a rollback (2026-10-29, round-2 audit; known limit, no code).** A refresh by the
    current release is written to `plugin_settings` only; v3.18.0 reads `app_settings`, which holds the
    tokens as they were at the one-time copy (the reverse direction is carried by `resyncAfterRollback`).
    If Qonto rotates refresh tokens, the copy v3.18.0 holds may have been consumed, and the connection
    shows as expired after a rollback. Mirroring the token into `app_settings` was refused: it would make
    a plugin write a core table and it would have to be kept in step with `legacy_settings_seen`, for a
    behaviour of Qonto that cannot be verified without calling its API. The remedy is to reconnect Qonto
    from the Paiements en ligne settings after a rollback; no payment link already issued is affected.
    > **Sans test** — documented limit of a third-party behaviour, nothing to execute.

46. **The lockfile check and the smoke test cannot be sidestepped** (audit r2 N2, 2026-10-29). `npm ci` walks up from its cwd
    to a workspace root and installs from *that* root's lockfile, which is never checked: a release whose
    root or `server/package.json` declares `workspaces` is refused (`LOCKFILE_UNTRUSTED:workspaces
    declared`) and the install passes `--workspaces=false`. An npm alias (`"better-sqlite3":
    "npm:attacker@1"`) resolves from the registry with an integrity hash, so every entry must also be its
    own package: no `name` that differs from the path after the last `node_modules/`, and `resolved`
    starting with `https://registry.npmjs.org/<name>/-/`. The npm cache next to the releases directory is
    emptied once it exceeds 300 MB after an install (audit L-b), so it no longer grows with every update; a
    failure of that pruning is logged and never fails or masks the install. **The smoke test** (review of
    PR #855): `require('better-sqlite3')` by name would let Node answer from the release itself — the
    `server/package.json` self-reference (`name` + `exports`) or a `node_modules` shipped higher in the
    tree. So the smoke loads `<server>/node_modules/better-sqlite3` by absolute path, any archive member
    under a `node_modules` segment is refused (`ARCHIVE_NODE_MODULES_MEMBER`; `release.sh` ships none), and
    `server/package.json` must be named `guestflow-server` (`LOCKFILE_UNTRUSTED:server/package.json name`).
    Test: `release-install-isolation.unit.test.js`.
47. **A managed host without a release public key says so** (audit r2 N1, 2026-10-29). At boot the
    console logs a `[security]` line and keeps an open host alert « Versions non signées… » (shown on the
    home page and emailed every 24 h, `hostAlerts`) while `GUESTFLOW_RELEASE_PUBLIC_KEY` is unset; setting
    it closes the alert — only when it parses as an Ed25519 SPKI key (`toKey`); an unreadable key keeps the
    alert open (« illisible »), since nothing is installable then. The key is **not** mandatory: failing closed is the operator's decision, to be
    taken once the production signing key exists. Test: `release-signing-check.unit.test.js` (console).
48. **A release never ships a package it did not build, and its actions are pinned** (audit r2 N4 and
    L-a, 2026-10-29). Amends the second-review note of `plugins-phase-4-registry.md` rule 27: the `package`
    job downloads the previous release's packages only to compare content hashes, and a rebuild that
    differs from the published package fails with « bump the version » even when its sources did not
    change — release assets are mutable, and a reused package would have been signed by the release skill
    as if CI had built it. `--previous-tag` is gone. Every action of every workflow is pinned by its full
    commit SHA, the exact tag in a trailing comment (`# v7.0.1`). Step 8b's and step 7's CHECK in the release skill list the
    real assets (plugin `.tgz` packages included). Safe reuse was considered and not done: the previous
    release's `plugins-dist/SHA256SUMS` lives in the same mutable release, and the release public key is
    deliberately not committed (the signing key is held off GitHub, rule 41), so CI cannot verify a
    signature; a verified reuse would need that public key committed, which is a decision of its own. Test: `plugin-packages-release.unit.test.js`.
49. **The "own tarball" check compares canonical URLs, not a string prefix** (audit r3 R3-1, 2026-10-29). Rule
    46's prefix match ran on the raw `resolved` string, but npm parses it with `new URL()`, which collapses
    `..`: `…/better-sqlite3/-/../../evil/-/evil-1.0.0.tgz` passed and npm fetched `/evil/-/evil-1.0.0.tgz`.
    `resolved` must now equal its own `new URL().href` (no dot segment, no `%2e`, no backslash, no
    upper-case host), have origin exactly `https://registry.npmjs.org`, no query and no fragment, and its
    pathname must be exactly `/<name>/-/<unscoped name>-<version>.tgz`. The real lockfile passes. **The npm
    cache prune is safe without a lock** (audit r3, unverified item): `pruneNpmCache` only runs inside
    `installDependencies`, and two installs never overlap on one cache directory — a space's cache is next to
    its own releases directory and updates are single-flight (409 `UPDATE_IN_PROGRESS`); the console's cache
    is next to its releases directory and `releases.install` refuses a second install while one runs
    (`BUSY`). Test: `release-install-isolation.unit.test.js`.

**Edge cases**

- Update requested while offline → check/download fails → status `failed`, explicit message, the
  running version is untouched.
- Archive downloaded but SHA-256 mismatch → abort, partial file deleted, status `failed` naming the
  integrity check (a corrupted *or tampered* asset must never reach the disk as a release).
- `npm ci` fails (registry down, lockfile drift) → abort in staging, nothing swapped, app keeps
  serving the old version.
- New version boots but crashes after 30 s (e.g. a bad migration) → health check never passes →
  automatic rollback → the UI shows `rolled_back` with the reason.
- Rollback itself fails (previous release deleted by hand) → status `failed`, log explains the
  manual recovery command. This is the only path where GuestFlow can stay down.
- The helper is killed before it can report (PM2 `treekill`, an OOM kill, the host rebooting mid-swap)
  → the next boot reads the swap phase and the running version and concludes the run itself (rule
  30b). The update finishes in the UI instead of hanging on a spinner forever.
- User closes the browser mid-update → the update continues; the status file lets any later client
  see the outcome.
- Two admins click at the same time → second one gets 409 "Une mise à jour est déjà en cours".
- Dev environment (no symlink layout, no PM2) → `selfUpdateSupported: false`; the version is shown,
  the update button is hidden behind an explanatory tooltip.
- Disk full during extraction → abort, staging directory removed, status `failed`.

50. **The lockfile's `version` and package name are validated before they build the tarball path** (audit r4, 2026-10-29). `isOwnTarball` requires `semver.valid(version) === version` and an npm package-name pattern (no `%`, one optional `@scope/`), so an encoded path such as `1.0.0%2F..%2Fevil%2F-%2Fevil-1.0.0` cannot ride in a URL that is byte-for-byte canonical. The real `server/package-lock.json` still has 0 violations. Test: `lockfile-provenance-names.unit.test.js`.

51. **No release check on an instance started without outbound access** (added 2026-10-30, audit R7
    L-1). With `GUESTFLOW_DISABLE_OUTBOUND=1` **and** `NODE_ENV=test` — both set by every E2E server
    (specs/tech/e2e-playwright-smoke-suite.md rule 23) — `runVersionCheck` returns `null` before any request,
    as a managed instance does: neither the boot check of rule 12, nor the hourly one, nor « Vérifier
    maintenant » reads the GitHub releases API, and `update-state.json` is not written. Before, an E2E
    run wrote ~112 KB of live release data 60 s after boot and depended on GitHub's unauthenticated rate
    limit. Unset, rule 12 is unchanged. The flag is honoured under `NODE_ENV=test` only (fail-closed, PR
    #896 review R-2): a production instance (`NODE_ENV=production`, or no `NODE_ENV`) that inherited it by
    mistake — a copy-pasted command, a stray env file — still checks, instead of silently never offering an
    update again. Test: `e2e-no-outbound.unit.test.js`.
    Reading recorded 2026-11-01 (audit R12 suites L-1): the unit tests of the version check and the version
    payload pass their environment (`env: {}`) instead of inheriting the shell's. A developer shell carrying
    the E2E flags turned « runVersionCheck stores what GitHub published » red, and made « keeps the last known
    answer when GitHub is unreachable » pass without ever calling the fake (it now counts the call); one
    carrying `GUESTFLOW_MANAGED=1` turned seven `buildVersionInfo` tests red. `buildVersionInfo(model, env)` now
    hands its `env` to `selfUpdateSupported` too, so the payload reads one environment throughout; in production
    both are `process.env`, as before.
    Test: « rule 51 — buildVersionInfo asks selfUpdateSupported about the environment it was given »
    (`self-update-controller.unit.test.js`, `{ GUESTFLOW_SELF_UPDATE: 'off' }` → the `=off` reason; red when
    the controller calls `selfUpdateSupported()` bare). Since the same day the `npm test` preload also drops the
    shell's GuestFlow flags ([server-test-isolation.md](../tech/server-test-isolation.md) rule 12).

52. **The release's unit suites run side by side** (added 2026-10-30, audit R8 M-2). `release.yml` runs the server
    suite in its own `server-tests` job (20-minute cap) and the client suite in a 3-shard `client-tests` matrix
    (15-minute cap each, `vitest run --shard=N/3`, the production build in shard 1), both after `verify` and
    beside `e2e`; `package` needs `[verify, server-tests, client-tests, e2e]`, so a single red shard still
    publishes nothing. Before, one `tests` job ran install, server suite, client suite and build one after the
    other under a 20-minute cap: at the size of inte/plugins (1 134 server and 625 client test files) the CI
    step times add up to 1 030–1 310 s, and the first release after the integration had a real chance of being
    cancelled at its limit with nothing published. Same split as the PR workflow
    (specs/tech/server-test-isolation.md rule 8). Test: `test-suite-calendar-and-ci-budget.unit.test.js`.
    *Amended 2026-11-22:* `server-tests` is itself a matrix of two (`fail-fast: false`, 20-minute cap each), running
    `node ../scripts/test-runner/run-test-shard.mjs N/2` like the PR workflow's `server` job
    (specs/tech/server-test-isolation.md rule 19). The first v4.2.0 run was cancelled at the 20-minute cap: the suite
    (14 784 tests) takes ≈12 min per half on the runner, ≈24 min whole, so it published nothing.
    *Amended 2026-12-21* ([`ci-lite-local-proof`](../tech/ci-lite-local-proof.md) rule 23): **the jobs are gone.** `server-tests`, `client-tests`
    and `e2e` are removed from `release.yml`: the suites ran whole on the Mac (`npm run verify -- --full-e2e`), which published `local/verify` with
    « e2e full » on the commit. The first step of `verify` (`scripts/check-release-proof.mjs`) requires that proof on the tagged commit, or on the head of
    the pull request that produced it when both hold the same tree, and is red before anything is built otherwise; `package` needs `verify` only. A
    `workflow_dispatch` rehearsal reads no proof. Test: `test-suite-calendar-and-ci-budget.unit.test.js`, `release-proof-decision.unit.test.js`.

    *Amended 2026-12-31 (`e2e-repository` rule 11):* the proof is now two statuses, `local/verify` and `local/e2e`, each green (`ci-lite-local-proof` rule 23).
53. **A rollback never mails « Ce lien est valable jusqu'au . »** (added 2026-10-31, audit R9 database N1; same
    class as rule 43). A content migration stays in the database when the code rolls back (rule 31).
    specs/payments/payment-link-lifecycle.md rule 36 writes « Ce lien est valable jusqu'au {{paymentLinkValidUntil}}. » into
    the untouched request templates and the acompte reminder; the release before it renders an unknown token as
    an empty string and stores no end on its links, so every request it sent would have read « jusqu'au . ».
    Two options were weighed: accept it as a known limit (sending is manual, the operator reads the preview), or
    make the text safe. Chosen: safe (payment-link-lifecycle rule 59). The sentence sits in its own
    `{{#if hasPaymentLinkValidUntil}}…{{/if}}` block, a flag only this release sets; the earlier renderer reads an
    unknown flag as false and drops the whole line, so a rolled-back instance mails the text of before rule 36.
    The block cannot nest inside `{{#if hasPaymentLink}}` (the renderer is single-level), so it follows that
    block's `{{/if}}`. Installs already migrated by v1 are moved by `payment_link_valid_until_sentence_v2`, on
    untouched sides only (SHA-256), at the same boot as v1 on an install that never ran it. An operator who edited
    the sentence keeps their text, and with it the old behaviour under a rollback. Test:
    `payment-link-valid-until-rollback.unit.test.js`.
54. **A core MAJOR never switches the plugins off by itself** (D24, Adrien, 2026-11-09; audit R34-CON-H1).
    A release boots its plugins from packages (`plugins-dist/SHA256SUMS`), each judged against the root
    `package.json` version. A core major is a decision about this repository's outside consumers (rule 2); a
    plugin's contract is the SDK (`sdk/version.js`), so a plugin is judged on its `sdk` range and on the floor
    of its `guestflow` range, never on a ceiling (`plugins-phase-4-registry.md` rule 62). Installing 4.0.0 over
    3.x keeps every bundled and installed plugin loaded while SDK 2 is served. The release cannot ship a
    plugin its own core refuses: `check-plugin-versions` reads the bundled manifests against the version
    released (the skill's pre-flight with `--core-version X.Y.Z`, then the release PR's CI and the `verify`
    job on the root version) and fails otherwise; the health check alone would not see it, plugins refused at
    boot do not fail `/api/health`. Test: `plugins-bundled-admit-release.unit.test.js`.
55. **The update log records every staging step with its result** (added 2026-11-11, shadow trial of 4.0.0). The
    log `logs/update-<version>-<ts>.log` opened by `startUpdate` used to hold the header and the swap, nothing of what
    happened between: an operator reading it could not tell that the archive had been downloaded, its SHA-256 and
    signature checked, extracted and installed. `stageRelease` now takes `log(line)` and writes one line per step as
    it completes — `téléchargement : OK, <archive>, <n> octets`, `signature : OK, SHA256SUMS signé par la clé configurée`
    (or `non vérifiée, aucune clé de signature configurée`), `SHA-256 : OK, <hash>`, `extraction : OK, structure de la
    version <v> vérifiée`, `dépendances (npm ci) : OK`, `mise en place : OK, releases/<v>` — and, on a failure,
    `<step> : ÉCHEC` before the controller's own `ÉCHEC (<code>)` and message. The controller adds
    `sauvegarde de la base : OK, <file>` and `bascule : lancement de l’assistant de mise à jour`. A log that cannot
    be written never stops an update. Test: `self-update-log-steps.unit.test.js`.
56. **A release body never exceeds what GitHub accepts** (added 2026-11-11, shadow trial of 4.0.0: the folded 4.0.0
    section was 408,000 characters, GitHub refuses a release body above 125,000). The body is the `CHANGELOG.md`
    section as `release.yml`'s awk extracts it. `node scripts/build-changelog.mjs --check-digest X.Y.Z` — which the
    `verify` job runs — now also fails when that body exceeds 125,000 characters, measuring it with a function that
    reproduces the awk line for line (`releaseBodyOf`); the preview and `--release` print a warning when the
    pending changelog or the folded section is over the limit. The way out is the one taken for 4.0.0: condense the
    fragments into one bullet group per domain and keep the full detail in a committed archive,
    `docs/changelog/<version>-detail.md`, which the section's last line points to (a `changelog.d/detail--<slug>.md`
    fragment: its text closes the folded section, after every category, as the bullet of a `### Détail` heading of its own —
    the parser of 3.21.0, which renders the notes of the first release it installs, appends any non-bullet line to the
    previous bullet and cannot be changed; test `release-body-size-guard.unit.test.js` runs that parser, kept verbatim in
    `tests/fixtures/releaseClient.v3.21.0.js`, on a folded section). Every `Migration` item stays
    explicit in the condensed section. Test: `release-body-size-guard.unit.test.js`.
57. **A schema floor: a database migrated by 4.2.0 is never handed to an older release** (owner decision Q-C1 a, 2026-11-12; pricing-components
    rule 85). 4.2.0 rebuilds the two line tables without their article primary key; the previous release's arrival-SAS commit
    (`ON CONFLICT(reservationId, optionId)`) cannot run on them. The migration therefore stores a **schema floor**, `4.2.0`, in the database
    (`migrations` row `schema_floor`, written in the same transaction as the rebuild, only ever raised, never lowered). The updater reads it:
    `POST /api/system/update` refuses a target below the floor, `422 BELOW_SCHEMA_FLOOR`, with the short impersonal message « Cette version est
    plus ancienne que la base de données : installation refusée. » and nothing is staged. Limits, stated honestly: the floor is read by the code that
    is installed (rule 35), so the install of 4.2.0 itself is guarded by the 4.0.x updater, which knows no floor; and the helper's automatic
    rollback of rule 31 (a boot that fails after its migration) still lands on the previous release, whose only loss is the arrival-SAS commit of
    an option or resource line until roll-forward. Test: `schema-floor.unit.test.js`.
    > _Amended 2026-11-15 (end review R1-1, R1-2) — what the floor protects, stated honestly._ The floor guards **future installs only**: the
    > updater refuses to install a target below it. It never stops the two routes that actually put older code on this database — the helper's
    > automatic rollback (performed by the previous release's helper, rule 35) and a manual repoint of `current` — because neither reads it.
    > What protects them instead:
    > - **The automatic rollback.** The one step the previous release cannot run on (the rebuild of the line tables, pricing-components rule
    >   85, T10) waits until the helper has verified the release: a boot whose `update-status.json` says the swap towards this version is still in
    >   flight (`swapping` / `restarting`, a rollback under way included) leaves it for later, and the running process applies it — and raises the
    >   floor — as soon as the **helper** has written `done` (checked every 3 s, `utils/updateVerification.js`, `runTrueLinesWhenVerified`).
    >   _Amended 2026-11-15 (end-review verification V-3):_ the `done` the boot writes itself (rule 30b) is not the helper's verdict — it lands at
    >   `listen`, while the helper is still polling health. The boot marks its own verdict `concludedBy: 'boot'`; the helper rewrites the whole file
    >   without that field, so its `done` is the signal. A boot `done` with no helper verdict (a helper that died) ends the wait after
    >   `HELPER_WINDOW_MS` (10 min: the helper's 120 s health-check timeout plus the rollback restart). A fresh install (no status file, `idle`) runs
    >   T10 and the floor at boot. A 4.2.0 that fails its verification — before `listen` or after, `HEALTHCHECK_TIMEOUT` included — is therefore
    >   rolled back onto a database 4.1.0 runs unchanged: every other 4.2.0 step adds a table, a column or a trigger 4.1.0 ignores, or relaxes a
    >   `NOT NULL`. Until the helper's verdict 4.2.0 runs with the article key, so a second line of an article already on the stay is refused.
    >   Test: `pricing-true-lines-wait-for-helper-verdict` (fresh install, verified update, rollback after a failed health check, dead helper).
    > - **The departure charges.** A trigger (`trg_departure_line_guard`, T12) refuses to delete a departure charge line of a stay that still
    >   exists unless the deleting code names it first in `departure_line_deletes`, which only 4.2.0 does: 4.1.0's fiche save (it deletes and
    >   re-inserts every custom line, and would bill those charges a second time inside `finalPrice`) fails loudly instead.
    > - **Everything else is unsupported.** Running a release older than 4.2.0 on a database 4.2.0 has served (a manual repoint, a restored older
    >   release) is not supported once the new tables are used: the old fiche save renumbers the lines and drops their new columns (the
    >   `line:<table>:<lineId>` keys of the refunds and notes then name lines that no longer exist), re-prices a second line of the same article at
    >   today's catalogue price, its link lifecycle withdraws an open outside-sale link as an orphan, and its arrival-SAS commit throws. The release
    >   notes say so. Tests: `pricing-sales-migration-rollback` (v4.1.0's own statements), `schema-floor`.
58. **A lockfile's root version follows `package.json`** (loop r2 RR2-15, 2026-11-28). The root, `server/` and `client/` `package-lock.json` carry
    the package version twice (top level and `packages[""]`); they had stayed on 4.2.0 while `package.json` moved to 4.9.0. They are set to it, the
    release skill bumps `package.json` AND the lockfile roots in one step (`npm version X.Y.Z --no-git-tag-version` per folder, nothing installed) and
    stages the three lockfiles with the three `package.json`, and a test fails when one lags. Test: `release-lockfile-root-versions.unit.test.js`.
59. **The pre-flight is one command, and it does not replay the suites** (loop dec3 release-1, release-10, 2026-12-25). `npm run release:preflight X.Y.Z`
    (`scripts/release-preflight.mjs`) reads the last weekly `unit-tests.yml` run on `master` and `e2e.yml` run of `guestflow-e2e`, and runs the plugin
    package check (the removal matrix moved to `npm run release`, 2026-12-31, `e2e-repository`), and prints one `ok`/`FAIL` line per step; a red weekly run prints `READ` and does not fail the command (its cause is named in the report, fixed first when still on `master`), the packages stay blocking. No suite is run by the pre-flight: the two proofs of step 5,
    `npm run verify` and `npm run release`, are what the release reads (`ci-lite-local-proof` rule 23).
    `apply-version-fragments.mjs --apply` prints `wrote <path>` for each file it wrote, and step 5 stages those paths. `.impeccable/` is in `.gitignore`
    (an untracked folder made `verify` refuse the tree). Test: `release-preflight.unit.test.js`.
60. **The release is compared with the newest PUBLISHED release below it** (loop dec3 release-5). `scripts/previous-release.mjs X.Y.Z` reads the published
    releases (no draft, no pre-release) and gives the newest below X.Y.Z, never the newest tag: a failed release leaves a tag with no packages, and a
    hotfix tag off `master` is not an ancestor. The `package` job and the pre-flight download its `*.tgz` and a missing package set fails; only « no earlier
    release » skips the comparison (`plugins-phase-4-registry` rule 27). Test: `release-preflight.unit.test.js`.
61. **The merge guard names both checks** (loop dec3 release-4). `master` has no required status check and `ci lite` appears about 10 s after
    `gh pr create`, while `local/verify` is already there: the skill waits for `ci lite` to exist, then requires `ci lite`, `local/verify` and `local/e2e`, all, in `pass`
    before the squash-merge. Test: `release-preflight.unit.test.js`.
62. **A tag is never moved** (loop dec3 release-6). The recovery of a failed `verify` job is the next patch version (vX.Y.(Z+1), the unpublished section
    renamed, a new tag), never a tag moved by force-push (the harness refuses it). A missing or red proof keeps its re-run (`gh run rerun --failed`).
    Test: `release-preflight.unit.test.js`.
63. **The release branch is cut first, its PR opens at once, the checks run once on its tree, and an open `release:` PR locks `master`** (loop dec3 release-3, owner decision 2026-12-26).
    The skill cuts `release/vX.Y.Z` (step 2), folds and bumps (steps 3-4b), commits, pushes and opens the PR (step 5a), then runs `npm run release:preflight X.Y.Z`
    (weekly runs, packages), then `npm run verify` and `npm run release` (in `guestflow-e2e`: E2E and removal matrix) once, on that tree (5b, 5c): the matrix no longer judges a `master` the release may leave
    behind. While a PR titled `release:` is open no session merges into `master` (`CLAUDE.md` §5.1 step 7, §5.6); the fixes the run itself needs (a red found by a check)
    and a hotfix's fix are the exceptions, merged through the ordinary cycle and brought in by `git merge origin/master` (step 6's late-fragment catch stays as the net).
    The first `ci lite` of the PR is red (no proof yet) and is re-run once the proof is green on the same SHA. Test: `release-branch-first.unit.test.js`.
64. **An urgent fix has an official path** (loop dec3 release-7, owner decision 2026-12-26). The skill's « Urgent fix — the hotfix path »: the branch starts from the last
    published release (never a draft), the fix is merged on `master` through the ordinary cycle first and cherry-picked, `npm run release:preflight X.Y.Z` (weekly
    runs and packages), `npm run verify` on the hotfix commit and the E2E of the release it starts from (`npm run release -- --no-matrix` from the tag
    `guestflow-vX.Y.Z` of that release, in `guestflow-e2e`; *amended 2026-12-31, `e2e-repository` rule 14*) run on the hotfix commit, `release.yml` is not edited (the tag carries its
    own proof guard), and an ordinary PR brings the release back to `master` afterwards: the `## [X.Y.Z]` section, the deletion of the fix's `changelog.d/` and `versions.d/` fragments, and the versions the hotfix wrote (manifests, `sdk/version.js`, connector), so the next release neither folds nor bumps them twice. Only a `fixed--` lot. Test: `release-branch-first.unit.test.js`.
65. **A release is a draft until it is signed** (loop dec3 release-8, owner decision 2026-12-26; completes rule 41). `release.yml` creates the GitHub release with `--draft`, so the hourly
    check of an installation never offers an unsigned release (no more `SIGNATURE_MISSING` cards). `node scripts/sign-release.mjs sign <key> vX.Y.Z` downloads the draft's archive and
    `SHA256SUMS`, refuses to sign unless the sums list the archive's real hash **and** the log of the tag's Release run (`package` job, `cat SHA256SUMS`) printed the same line
    (`scripts/release-log-hash.mjs`), uploads the signature and publishes the draft (`gh release edit --draft=false`). Without a readable key the release stays a draft.
    Test: `release-branch-first.unit.test.js`.
66. **The merge command of `CLAUDE.md` §5.1 step 7 names both checks too** (loop dec3 release-4, owner decision and edit of `CLAUDE.md` 2026-12-26; extends rule 61). It waits for `ci lite`
    to exist, then `--watch --fail-fast`, then merges only when the passing checks are exactly `ci lite,local/verify`. Test: `release-branch-first.unit.test.js`.

---

## 4. Architecture

> **Fat backend, thin frontend.** Version comparison, release-notes parsing, eligibility, progress
> labels and history all come from the server as ready-to-render payloads. The client only renders
> them, polls the status, and reloads when told to.

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `server/src/domains/settings/routes/` | `server/src/domains/settings/routes/system.js` | C | Thin `/api/system` router: version, update status/check/start/dismiss |
| `server/src/index.js` (entry) | `server/src/index.js` | T | Mounts `/api/system`; calls `initOnBoot()` in the listen callback |
| `server/src/domains/settings/controllers/` | `server/src/domains/settings/controllers/systemController.js` | C | Orchestrates: eligibility, check-now, start update (staging → spawn helper), status assembly, history, boot hook, and the **installed → target span** the dialog reads (rule 20d) |
| `server/src/domains/settings/models/` | `server/src/domains/settings/models/updateStateModel.js` | C | Reads/writes the four state files (state, status, lock, runtime); history ring buffer |
| `server/src/middleware/` | `server/src/middleware/enforceRoleAccess.js` | — | **(none)** — `/api/system/*` inherits the deny-by-default guard, so the whole surface is admin-only without touching the security middleware |
| `server/src/domains/settings/constants/` | `server/src/domains/settings/constants/updatePhases.js` | C | Phase → French label, terminal phases, helper error code → French message |
| `server/src/domains/settings/utils/` | `server/src/domains/settings/utils/appVersion.js` | C | Reads the deployed root `package.json` once; memoised, `0.0.0-dev` fallback |
| `server/src/domains/settings/utils/` | `server/src/db/deploymentPaths.js` | C | Resolves the on-disk layout and answers whether this deployment can update itself, with a reason |
| `server/src/domains/settings/utils/` | `server/src/shared/semver.js` | C | Pure `parseVersion` / `isNewerVersion` / `isValidVersion` — unit-tested |
| `server/src/domains/settings/utils/` | `server/src/domains/settings/utils/releaseClient.js` | C | GitHub Releases API client: **release list** → target release + the notes of every other published version (rules 12b, 20d), asset lookup, `SHA256SUMS` parsing, changelog-body → structured sections keyed by canonical heading, and `splitSummary` — the operator digest on one side, the rest on the other (rule 20c). Injectable `fetch` for tests |
| `server/src/domains/settings/utils/` | `server/src/domains/settings/utils/updateStaging.js` | C | Download (host allowlist on every redirect hop + size cap) → SHA-256 verify → hardened extract → persistent links → `npm ci` + native rebuild + smoke test → promote staging dir; release pruning |
| `server/src/domains/settings/utils/` | `server/src/domains/settings/utils/releaseLinks.js` | C | Points a staged release at the secrets, uploads and certificates that must survive the swap (rule 25b) |
| `server/src/domains/settings/utils/` | `server/src/domains/settings/utils/updateHelper.js` | C | Builds the helper command line and spawns it detached; pure builder exported for tests |
| `server/src/domains/settings/utils/` | `server/src/db/dbBackup.js` | C | WAL-safe `better-sqlite3` `.backup()` + rotation (keep 5) — reused by the pre-update backup |
| `server/src/scheduledTasks.js` | `server/src/scheduledTasks.js` | T | Registers the update check (boot + 60 min) |
| `server/src/database.js` | — | — | (none — no schema change, settings keys only) |
| `scripts/` | `server/scripts/apply-update.sh` | C | The detached helper: symlink swap, PM2 restart, health verification, auto-rollback, logging |

**New dependency:** none. `node:child_process`, `node:crypto`, `node:zlib` and `tar` (system) cover
it; `better-sqlite3` already provides the WAL-safe backup. This is the first use of
`child_process` in the codebase — the only command it ever builds is `server/scripts/apply-update.sh` with
argument-array spawning (never a shell string), and every interpolated value is a
`^\d+\.\d+\.\d+$`-validated version.

### 4.2 Client side (`client/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| `client/src/pages/` | `client/src/pages/Dashboard.jsx` | T | Renders `<UpdateAvailableAlert />` in the existing alert stack |
| `client/src/pages/` | ~~`client/src/pages/SettingsPage.jsx`~~ | T | Renders `<SettingsSystemUpdateSection />` |
| `client/src/App.jsx` (shell) | `client/src/App.jsx` | T | Renders `<AppVersionBadge />` at the right end of the top bar, in place of the former `prod <sha>` pill |
| `client/src/components/` | `client/src/components/AppVersionBadge.jsx` | C | Top-bar installed version + update pill opening `UpdateDialog` |
| `client/src/components/` | `client/src/components/HeaderPill.jsx` | C | Generic tinted, tappable top-bar indicator: icon + optional count/label, semantic tone, French tooltip |
| `client/src/components/` | `client/src/components/UpdateAvailableAlert.jsx` | C | Admin-only dashboard alert: "GuestFlow X.Y.Z est disponible" + actions |
| `client/src/components/` | `client/src/components/UpdateDialog.jsx` | C | One digest **per version crossed** (rule 20d) + confirm, with every version's full changelog behind a « Tout le changelog » toggle (rule 20c); starts the update |
| `client/src/components/` | `client/src/components/UpdateProgressOverlay.jsx` | C | Full-screen progress, polls the status, reloads on `done`, shows `failed`/`rolled_back` |
| `client/src/components/` | `client/src/components/SettingsSystemUpdateSection.jsx` | C | Settings card: version, last check, "Vérifier maintenant", update action, history |
| `client/src/hooks/` | `client/src/hooks/useAppUpdate.js` | C | Single source of update state for the client: fetch status, poll while active, expose actions |
| `client/src/services/settingsApi.js` | `client/src/services/settingsApi.js` | T | `/api/system/*` calls |
| `client/src/constants/` | — | — | (none — every label comes from the server) |

**Component reuse declaration**

| Category | Components | Notes |
|---|---|---|
| **Consumed (existing generic)** | `StatusCard`, `SummaryItem`, `StatusBadge`, `ConfirmDialog`, `FormDialog`, `ErrorAlert`, `LoadingState`, `CollapsibleSection` | The settings card is a `StatusCard` + `SummaryItem` lines; the confirm is `ConfirmDialog`. |
| **Created (new generic)** | `HeaderPill` | The top bar had no indicator grammar of its own. `HeaderPill` is the one: it knows nothing about updates, only about being a tinted, tappable pill in the `AppBar` (icon + optional count/label + tone + tooltip), so the next thing worth surfacing there reuses it instead of hand-rolling another `IconButton`. |
| **Specific (kept feature-local)** | `UpdateAvailableAlert`, `UpdateDialog`, `UpdateProgressOverlay`, `SettingsSystemUpdateSection`, `AppVersionBadge` | The alert follows the established `<Feature>Alert` family of the dashboard (`EmailPendingAlert`, `NewReservationsAlert`, …) and the section follows the `Settings<Feature>Section` family. The overlay is a one-of-a-kind full-screen blocker tied to the restart lifecycle. |

### 4.3 API contract

| Method | Endpoint | Auth | Request | Response |
|---|---|---|---|---|
| GET | `/api/version` | none | — | **unchanged** — the pre-existing liveness probe (`env`, `commitSha`), reused by the swap helper. No app version is added to it: that would publish which release a public deployment runs |
| GET | `/api/system/version` | admin | — | `{ current, latest, updateAvailable, publishedAt, versions[], versionsTruncated, lastCheckAt, dismissedVersion, selfUpdateSupported, selfUpdateReason, updateInProgress, history[], lastFailure }` — `lastFailure` is `null` or `{ from, to, at, title, detail, logTail[] }`, worded by the server (rule 30c) |
| GET | `/api/system/update/status` | admin | — | `{ phase, label, terminal, fromVersion, targetVersion, startedAt, updatedAt, errorCode, error, logTail[] }` |
| POST | `/api/system/version/check` | admin | — | same shape as `GET /system/version`; `429` with `Retry-After` when called within 10 s |
| POST | `/api/system/update/start` | admin | `{ targetVersion }` | `202 { started: true, targetVersion }`; `409` update in progress; `400` version mismatch / unknown target; `412` `selfUpdateSupported: false`; `507` insufficient disk (`INSUFFICIENT_STORAGE`) or memory (`INSUFFICIENT_MEMORY`) |
| POST | `/api/system/update/dismiss` | admin | `{ version }` | `{ dismissedVersion }` |
| POST | `/api/system/update/acknowledge` | admin | — | `{ acknowledged: true }` — clears `lastFailure` (rule 30c) |

The release notes travel **inside the version payload** rather than behind a dedicated endpoint: the
hourly check already fetched and parsed them, so the dialog needs no second round-trip. The update
history travels there too, for the settings card.

`versions[]` is the span the operator is about to cross (rule 20d), **newest first**:
`[{ version, publishedAt, summary[], notes[] }]`, one entry per published version strictly newer
than `current` and not newer than `latest`. Within an entry, `summary[]` is the operator digest
(rule 20c) as plain strings and `notes[]` is every *other* section, `[{ key, title, items[] }]`.
Both splits are the server's: which part of a release an operator is shown, and which releases make
up "what is about to be installed", are decisions, not renderings. A release with no digest sends
`summary: []` and all its sections in `notes[]`, which is exactly what the client already knew how
to display. `versions[]` is empty when nothing is known — the dialog then says the version does not
detail its changes, as it always did.

`versionsTruncated` is true when the poll's fetch window (rule 12b) did not reach back to the
installed version, so the dialog can admit that older versions exist rather than imply the list is
the whole span.

Errors follow the existing shape (`{ error: 'CODE', message: '…' }`), messages in French.

### 4.4 CI/CD and tooling

| File | T/C | Responsibility |
|---|---|---|
| `.github/workflows/release.yml` | C | Tag-triggered, GitHub-hosted: `verify` (version, changelog, and the full local proof, rule 52) → `package` → `publish` |
| ~~`.github/workflows/deploy.yml`~~ | **D** | Deleted with the self-hosted runner |
| `release.sh` | T | Produces `guestflow-X.Y.Z.tar.gz` (was `.zip`), plus the SHA-256; drops the CRA-era `dist`→`build` rename? **no** — keeps it (the PM2 layout still expects `client/build`) |
| `scripts/build-changelog.mjs` | T | `--release X.Y.Z` now scaffolds the `### Summary` digest as a TODO; the new `--check-digest X.Y.Z` judges it (present, non-empty, no leftover TODO, at most 6 lines of at most 160 characters) and is what the workflow's verify job runs |
| `scripts/bootstrap-vm.sh` | C | One-shot VM migration: `current/` directory → `releases/<v>` + `current` symlink, writes `ecosystem.config.js`, keeps `data/` untouched |
| `.claude/skills/guestflow-release/SKILL.md` | C | The release workflow for Claude (see §4.5) |
| `scripts/release-preflight.mjs` | C | The pre-flight of rule 59: weekly runs, removal matrix, plugin packages, one line per step |
| `scripts/previous-release.mjs` | C | The newest published release below a version (rule 60), used by `.github/workflows/release.yml` and the pre-flight |
| `README.md` | T | Deployment section rewritten: no runner, release + in-app update, manual recovery commands |
| `CLAUDE.md` | T | New section: releases are tag-based, release notes mandatory, never re-introduce a self-hosted runner |

### 4.5 The `/guestflow-release` skill

`.claude/skills/guestflow-release/SKILL.md` is the reference for the steps; this section holds only what must stay true.

**A release runs end to end from one request.** The operator asks, and next hears from the skill when the release is published — the merge
included, under the narrow authorisation of rule 4 — or when something genuinely needs them. Each step carries a check.

Invariants:
- The version is derived from the fragment categories (`added`/`changed`/`removed`/`migration` → minor, `fixed` only → patch) and stated; a major is the user's call.
- The pre-flight is `npm run release:preflight X.Y.Z` (rule 59); no suite runs before the two proofs, `npm run verify` and `npm run release` (`guestflow-e2e`), the only runs `.github/workflows/release.yml` reads.
- The changelog is folded, the `### Summary` digest is written in French and passes `--check-digest X.Y.Z` (rule 20c); an empty section means nothing to release.
- The three `package.json` and the lockfile roots agree (rule 58); the other versions come from `versions.d/` through `scripts/apply-version-fragments.mjs` (its `wrote` lines are what step 5 stages).
- The release PR holds nothing else, is merged with `--squash` only once `ci lite`, `local/verify` and `local/e2e` are all `pass` (rule 61), and a fragment that reached `master` meanwhile is folded in first.
- The tag is on the merged `master` commit, after the refusals of the `verify` job have been run locally; a tag is never moved (rule 62).
- The published release is signed at once (rule 41), and publishing never installs anything.

### 4.6 Target layout on the VM

```
~/guestflow/
  current -> releases/1.3.0          # atomic symlink swap
  releases/1.3.0/{server,client,package.json}
      server/.env.local -> ../../../data/.env.local   # linked at staging (rule 25b)
      server/uploads    -> ../../../data/uploads
  releases/1.2.1/…                   # kept: last 3
  ecosystem.config.js                # PM2 process definition (env lives here, persistent)
  data/
    guestflow.db  .env.local         # unchanged, already persistent
    uploads/                         # moved out of the release by bootstrap-vm.sh
    backups/guestflow-pre-v1.3.0-<ts>.db
    update-state.json  update-status.json  update.lock  runtime-state.json
  logs/update-1.3.0-<ts>.log
```

`ecosystem.config.js` carries `NODE_ENV`, `HTTPS_ENABLED`, `TRUST_PROXY_HOPS`, `DB_PATH`,
`SKIP_MIGRATIONS` — the values `deploy.yml` used to pass inline — so a restart never depends on a
workflow's environment again.

**Finding `data/` when `DB_PATH` is not declared.** A host can legitimately leave it unset and rely
on the historical wiring instead — `current/server/guestflow.db` symlinked into `data/` — which is
exactly how the production VM was set up. The data directory is therefore resolved through
`realpath` on the database file, not from the declared path: taking the link at face value would
place `data/` *inside* the release, where the update state would be destroyed by the very swap it
has to survive, and where `selfUpdateSupported()` would look for `releases/` and
`ecosystem.config.js` one level too deep.

---

## 5. Data model

**No schema change.** State lives in four JSON files under `data/`, each with a single writer:

| File | Writer | Content |
|---|---|---|
| `data/update-state.json` | the app | Last release seen on GitHub (version, date, plugin asset), the **parsed notes of each published version in the poll's window** (`releases[]`, capped at 30, newest first — rule 12b), `lastCheckAt`, `dismissedVersion`, and the 5-entry history ring buffer |
| `data/update-status.json` | the app during staging, then `apply-update.sh` during the swap | Current phase — the only channel that survives the process being replaced |
| `data/update.lock` | the app | `{ pid, targetVersion, startedAt }` — concurrency guard, stale after 30 min |
| `data/runtime-state.json` | the app at boot | `{ version, pid, bootedAt }` — how the helper proves the *right* version came back |

Why files and not the `settings` table, which is where configuration normally lives: the status has
to be readable by the *new* process to report the outcome of the update that killed the old one, and
writable by `apply-update.sh` — a shell script running after we are dead, on a host where shelling
out to `sqlite3` is not guaranteed. Every write is atomic (tmp file + rename), so a crash can never
leave a half-written state to be read back as garbage.

`update-state.json` and `update-status.json` are also the reason the settings table needed no new
column: none of this is user configuration, it is deployment state.

**One history line per update run.** Each history entry carries the run's `startedAt` — the same
value the status file holds and the helper receives as `--started-at` — and that is what makes an
entry unique, not the `historyRecorded` flag. The flag alone cannot do the job: `apply-update.sh`
rewrites the whole status document when it finishes, resetting the flag, so a run already concluded
at boot (rule 30b) would be logged twice. A later boot reporting a *different* outcome for the same
run replaces the line rather than adding one — a rollback must never leave a stale `done` standing
beside it.

**Data impact:** none on existing records. The pre-update backup adds a file per update under
`data/backups/` (rotated, 5 kept). The VM layout migration (`bootstrap-vm.sh`) moves directories
around `~/guestflow/` but never touches `data/`.

---

## 6. UI / UX

### 6.1 Dashboard — `UpdateAvailableAlert`

Rendered in the existing alert stack of [Dashboard.jsx](../../client/src/pages/Dashboard.jsx#L363),
admin only, only when `updateAvailable && version !== dismissedVersion`.

> ⬆️ **GuestFlow 1.3.0 est disponible** — vous utilisez la 1.2.1.
> [Voir les nouveautés]  [Plus tard]

Severity `info`, same visual family as `EmailPendingAlert` / `NewReservationsAlert`.
When `selfUpdateSupported` is false the alert still informs, but the primary action becomes
"Voir les nouveautés" only, with a caption explaining the manual procedure.

### 6.2 `UpdateDialog`

Title `Mise à jour vers GuestFlow 1.3.0`, subtitle `Publiée le 20 août 2026`.

**Rule 20c — the digest leads, the changelog waits.** The body opens with the release's `### Summary`
block and nothing else: at most six short lines, each saying what changes for the operator. Every
other section (Ajouts / Modifications / Corrections / Migration) sits behind a « Tout le changelog »
toggle, collapsed by default and reversible via « Masquer le détail ».

**Rule 20d — one block per version crossed.** When the installed version is more than one release
behind, the body lists every version between the two, newest first. A caption under the title counts
them — *« 3 versions depuis la 2.0.0 »* — and each block is headed by its own version and date
(`2.3.0 — 22 août 2026`, `subtitle2`, muted) followed by that version's digest. « Tout le changelog »
unfolds the remaining sections of **every** listed version, in the same order, each still under its
version heading. When the span is exactly one version — the usual case — nothing changes visually:
no caption, no version heading, since the dialog title and subtitle already name that version and
that date. Repeating them would be noise on the screen the operator sees ninety-nine times out of a
hundred.

A version published **before the digest convention** carries none. On its own it still shows its
sections in place, with no toggle — the rule-20c fallback, unchanged. Inside a span it does not:
one version deballing its whole changelog buries the digests of the versions around it, which is the
problem rule 20c exists to solve. It shows *« Pas de résumé pour cette version. »* and its detail
waits behind the toggle with everyone else's.

When `versionsTruncated` is set, a last muted line admits the horizon:
*« Les versions antérieures à 1.9.0 ne sont pas listées. »* An operator that far behind is better
served by an honest gap than by a list that looks complete.

The reason is the moment: this dialog is read by someone deciding whether to replace the software
running their business, and 2.2.0 answered that question with roughly a hundred lines of prose. The
detail is not deleted — it is published, and one click away — but it is no longer the price of
reaching the button.

A release published before this convention carries no digest. The dialog then shows its sections
exactly as it always did, with no toggle: the fallback is the old behaviour, not an empty dialog.

The server sends `summary` (the digest lines) and `notes` (the remaining sections) already split, so
the client renders and never decides. No markdown renderer on the client.

Footer caption: *« Une sauvegarde de la base est faite avant l'installation. L'application sera
indisponible environ une minute. »*
Actions: `Installer maintenant` (primary) / `Plus tard`.
`fullScreen` on `xs`.

**The digest is written in French**, unlike the rest of `CHANGELOG.md` and unlike every other
document in this repository (CLAUDE.md §2). It is the one block whose entire purpose is to be read
inside the application, under a French heading, by a French operator — the same reason the UI strings
are French. The heading stays `### Summary` so the parser keys off a stable, language-free token.

### 6.3 `UpdateProgressOverlay`

Full-screen blocking overlay from the moment the update starts:

> **Mise à jour vers la 1.3.0**
> Téléchargement… / Vérification de l'archive… / Installation des dépendances… /
> Sauvegarde de la base… / Redémarrage…
> *La page se rechargera automatiquement.*

Polls `GET /api/system/update/status` every 2 s. Network errors during the restart window are
expected and shown as "Redémarrage en cours…", not as a failure. On `done` →
`window.location.reload()`. After 5 minutes without resolution, a "Recharger la page" button
appears. On `failed` / `rolled_back`: the overlay turns into an error card with the French reason,
the log tail behind a `CollapsibleSection`, and a "Fermer" button — the app is still usable, it is
simply still on the old version. The two helper phases added by rule 30b read from the server label:
`confirming` (« Vérification que la X.Y.Z répond… (jusqu'à 2 min) ») and `rolling_back`; a
`failed` / `ROLLBACK_FAILED` that the running `fromVersion` disproves is shown as `rolled_back`
(« Mise à jour annulée : la A.B.C a repris », rule 30d). The overlay holds no wording of its own.
After it is closed, the failure stays visible as the home subject `update-failed`
(`UpdateFailedAlert`: « Voir le journal » primary, « Réessayer la X.Y.Z », « J'ai compris ») until
acknowledged or until a later install succeeds (rule 30c).

### 6.4 Settings — `SettingsSystemUpdateSection`

A `StatusCard` titled **Système et mises à jour** with `SummaryItem` lines: version installée,
dernière vérification. A newer release is named by the badge (« Version X.Y.Z disponible ») and the
`Installer la X.Y.Z` button only.

> 2026-12-09: the « Version publiée » line was removed — it repeated the badge, the install button
> and the header pill (§6.5), which already name the available version.
Actions: `Vérifier maintenant` (with a spinner and the 10 s throttle surfaced as a disabled
state), `Installer la mise à jour` (hidden when nothing to install or unsupported).
Below, a collapsible **Historique des mises à jour** (last 5).

### 6.5 Barre du haut — `AppVersionBadge` + `HeaderPill`

> 2026-10-19 (`specs/planning/shell-and-home-day-first.md` rule 16, decision 3 of the UI/UX review): the
> installed version moved to the foot of the drawer (« GuestFlow vX.Y.Z », `AppVersionFooter`); the
> top bar keeps only the update pill. The dashboard alert is now the home subject `update-available`.

Right end of the application's `AppBar`, on every page, admin only:

> `v2.1.0`  ( ⬆ 1 )

The version is plain monospace caption text, not a control — nothing to click when there is nothing
to do. When a newer release exists, a **`HeaderPill`** joins it: fully rounded, primary-green
`SystemUpdateAltIcon` on a 10 %-alpha primary background (20 % on hover), followed by the count of
pending updates — one, today, since GuestFlow updates as a single unit. Tooltip *« GuestFlow 2.2.0
est disponible »*, `aria-label` *« … — voir les nouveautés »*, and a click opens `UpdateDialog` — the
same release notes and the same "Installer maintenant" as the dashboard alert, reachable from
wherever the operator happens to be.

The pill shape is borrowed from Sowel's header indicators, which solve the same problem in the same
place: an affordance living in the shell of every page has to be visible without being hunted for.
The `IconButton` this replaces was correct and invisible. The colour is GuestFlow's, though —
primary fir-green rather than Sowel's red — because a published release is an opportunity, not an
incident, and the « Maison » palette reserves red for things that are wrong.

The `HeaderPill` itself carries no update knowledge: icon, tone, optional count, optional label
(hidden on `xs`), tooltip, click. It is the top-bar sibling of `StatusBadge` — same soft-background
grammar, sized for the bar and clickable — so the next indicator that has to live up there
(pending emails, iCal conflicts) does not reinvent one.

This whole area replaces the former `prod <commit-sha>` pill. A commit SHA answered "which build"
only for someone able to map it back to a commit; the release version is the identifier the
changelog, the GitHub release and the update dialog all speak in — and the one the operator quotes
when something looks wrong.

Per rule 20b: the pill survives a "Plus tard" (the alert is what goes quiet, not the way back), and
disappears while an update runs.

### 6.6 Responsive

- `xs` — alert text wraps to two lines, actions stack full-width; dialog `fullScreen`; overlay
  padding reduced, steps stay on one column; settings card actions stack vertically. The top-bar
  badge stays visible (version + pill fit next to the search magnifier), and is hidden only while
  the mobile search field is expanded over the whole bar. The pill stays visually compact in the
  56 px bar but its touch target reaches the 44 px floor through a transparent overlay, so the
  shape does not have to grow to be tappable; a `label`, if one is ever passed, drops off below
  `sm`.
- `md` — alert on one line with trailing actions; dialog standard.
- `lg` — unchanged from `md`; the settings card sits in the existing single-column settings flow.

### 6.7 `PageActionBar`

No new page is created. `SettingsPage` keeps its existing bar (Enregistrer / Annuler); the update
actions live inside the section card, not in the bar, because they are not part of the settings
save flow.

---

## 7. Test plan

### Server unit tests (82 new, `cd server && npm test` → 16606 green)

- [x] `tests/self-update-failure-visible.unit.test.js` (10) — rules 30b, 30c, 30d: the boot waits for a live
      helper, `confirming` / `rolling_back` phases, `ROLLBACK_FAILED` proven wrong by the running version,
      `lastFailure` kept / acknowledged / cleared by a later `done`, the `update-failed` home subject and
      `update-available` stepping aside.

- [x] `tests/self-update-semver.unit.test.js` — strict parsing, numeric (not lexicographic) ordering,
      and "no update" for every unparseable or rolled-back input (rules 2, 13).
- [x] `tests/self-update-release-client.unit.test.js` — host allowlist (lookalike hosts, plain HTTP,
      a real GitHub host that is not an allowed one), CHANGELOG headings → French sections, wrapped
      bullets, `SHA256SUMS` parsing, and every way a release payload can be refused as untrustworthy.
- [x] `tests/release-notes-digest.unit.test.js` (rule 20c) — headings carry their canonical key,
      `splitSummary` hands the digest to the dialog and folds the rest, a pre-convention release
      falls back to showing everything, and a null/garbage state file yields empty rather than
      throwing. Then `checkDigest`/`sectionFor`, imported from `scripts/build-changelog.mjs` so the
      release workflow's gate and this suite are provably the same rule: missing block, leftover
      TODO, empty block, seven lines, a 161-character line, and cutting one version out of a file.
- [x] `tests/self-update-staging.unit.test.js` — archive members: symlinks and hardlinks in **both**
      tar dialects, absolute paths, `..` traversal, foreign roots; a redirect that leaves the
      allowlist; the size cap on both the declared and the actual length; the layout and version
      assertions; the full staging chain against a real tarball; and a checksum mismatch installing
      nothing (rules 22-25, 27).
- [x] `tests/self-update-helper.unit.test.js` — the argv builder refuses every version string that
      could break out of the shell helper's status JSON or its command line; the child is spawned
      through `setsid --fork` with an argv array, and falls back to a plain detached bash on a host
      with no `setsid` (rule 28).
- [x] `tests/self-update-state.unit.test.js` — lock acquire/release, staleness, corrupted state read
      as empty, history cap, and the boot reconciliation recording a finished update exactly once
      (rules 32, 36, 38); a boot on the target version concluding a swap the helper never reported,
      the symmetric case for a rollback, everything `concludeAbandonedSwap` refuses to guess, and
      one history line per run whether the boot, the helper, or both conclude it (rule 30b).
- [x] `tests/self-update-release-links.unit.test.js` — the staged release reads the *same*
      `.env.local`, a first install links a file that does not exist yet so generated secrets land
      in `data/`, uploads survive, archive-shipped files are folded in rather than dropped, the
      persistent copy wins on conflict, certificates are linked only where they exist, and relinking
      is idempotent (rule 25b).
- [x] `tests/self-update-db-backup.unit.test.js` — the WAL-safe snapshot captures rows a plain `cp`
      misses, a failed backup propagates, rotation keeps 5 and leaves foreign files alone (rule 26).
- [x] `tests/db-backup-rotation-order.unit.test.js` (2) — rotation and listing order by timestamp, so `4.30.10` is kept over `4.30.5` (rule 26).
- [x] `tests/self-update-release-span.unit.test.js` (rules 12b, 20d) — a release *list* yields the
      target and the notes of the versions behind it; the order is by version, not by the order
      GitHub answered in; drafts, pre-releases and foreign tags are ignored; a newest release with a
      broken asset offers nothing rather than advertising the one below it, yet keeps its own
      changelog; the span is filtered to `current < v <= latest`, ordered newest first and split per
      version; a full first page that still does not reach the installed version reports
      `versionsTruncated`, and one whose oldest entries are already installed does not; and a state
      file written by the previous shape reads as an empty span rather than throwing.
- [x] `tests/self-update-controller.unit.test.js` — the version and status payloads, the dev-tree
      refusal with its reason, the loopback health URL, the French failure messages, and the hourly
      check keeping its last answer when GitHub is unreachable (rules 14, 21, 37). Every call passes an explicit
      environment, so the file is green whatever the shell exports, and one test passes
      `GUESTFLOW_SELF_UPDATE: 'off'` to prove the payload reads that environment (rule 51, reading of 2026-11-01).

### Client tests (42 new, `cd client && npm test` → 5301 green)

- [x] `UpdateFailedAlert.test.jsx` (3) — server wording and the three actions, the log unfolding inline,
      « J'ai compris » acknowledging then refreshing; `SettingsSystemUpdateSection.failure.test.jsx` (2) —
      the « Dernière mise à jour annulée » badge (rule 30c).

- [x] `UpdateDialog.test.jsx` (rule 20c) — the digest is what is shown and the sections are absent
      until « Tout le changelog » is clicked, the detail folds back, a release without a digest shows
      its sections with no toggle at all, a digest with no sections offers no toggle either, a
      release with neither says so, and the install button never waits on any of it.
- [x] `UpdateDialog.test.jsx` (rule 20d) — two skipped versions render two digests under their own
      version headings with the count caption, « Tout le changelog » unfolds every version's
      sections in the same order, a single-version span shows neither caption nor version heading,
      a digest-less version inside a span says so and keeps its detail folded, and a truncated span
      admits the versions it is not listing.
- [x] `UpdateAvailableAlert.test.jsx` — silent for a non-admin (and no admin call made at all),
      silent when up to date / postponed / already updating, "Plus tard" postpones that exact
      version, and the install button opens the notes dialog before anything is triggered.
- [x] `UpdateProgressOverlay.test.jsx` — takes over on mount when an update is already running,
      renders a failing poll as "Redémarrage en cours…" rather than a failure, reloads on `done`,
      and shows the rollback with its log tail.
- [x] `SettingsSystemUpdateSection.test.jsx` — up-to-date / available / in-progress / unsupported
      states, the throttled check surfacing the server's message, and the history rendering.
- [x] `AppVersionBadge.test.jsx` — the top bar shows the installed version and nothing to click when
      up to date, no version and no admin call at all for a non-admin, the counted pill opening the
      notes before anything installs, the pill surviving a « Plus tard » (rule 20b) and stepping
      aside while an update runs.
- [x] `HeaderPill.test.jsx` — a counted, labelled pill is a button that calls back on click, an
      icon-only pill still names itself for screen readers (and shows no stray count), and the
      neutral tone renders muted rather than not at all.

### Manual verification

Done before merge (2026-08-20):

- [x] **UI, desktop (1512px) and mobile (390px)** — with a published release simulated in
      `update-state.json`: the dashboard alert announces the version, the dialog renders the notes
      grouped by section, and the Réglages card shows installed/published/last-check plus the
      history. On mobile the alert stacks with full-width actions and the dialog goes full-screen.
- [x] **The dev tree correctly refuses to update itself** — the install button is disabled and the
      dialog states the reason (`no « current » symlink`), instead of failing halfway through.
- [x] **The swap helper, both outcomes**, against a fake deployment (a `releases/` tree, a fake
      `pm2` that stamps `runtime-state.json` the way a real boot does, and a real HTTP endpoint):
      - new version answers → `current` → `releases/1.1.0`, status `done`, exit 0;
      - **PM2 relaunches the old code anyway** (the silent-failure case this design exists for) →
        detected as `WRONG_VERSION`, symlink rolled back to `releases/1.0.0`, previous version
        serving again, status `rolled_back`, exit 1, and the log says why.
- [x] **The release workflow's shell logic** — the CHANGELOG grep accepts the matching section and
      refuses a missing one; the `awk` extraction returns exactly the section body that becomes the
      release notes.
- [x] **The top-bar badge, desktop (1512px) and mobile (390px)** (2026-08-20) — up to date it reads
      `v2.1.0` alone; with a 2.2.0 simulated in `update-state.json` the icon appears beside it and
      opens the notes dialog from the dashboard, which on the dev tree correctly refuses to install
      (« current » symlink absent). At 390px version and icon still fit next to the search
      magnifier, and the dialog goes full-screen.
- [x] **The top-bar pill, desktop (1512px) and mobile (390px)** (2026-08-22) — with a 2.4.0 simulated
      in `update-state.json`: the green pill sits right of `v2.3.0`, hover darkens it and shows
      « GuestFlow 2.4.0 est disponible », and a click opens « Mise à jour vers GuestFlow 2.4.0 ». At
      390px the burger, the wordmark, the search magnifier, the version and the pill all still fit on
      one line with no horizontal scroll.
- [x] **The installed → target span, desktop (1512px) and mobile (390px)** (2026-08-22, rule 20d) —
      an isolated instance pinned to 2.0.0, polling the **real** GitHub releases: the dialog offers
      2.3.0, captions « 3 versions depuis la 2.0.0 », and lists 2.3.0's six-line digest then 2.2.0
      and 2.1.0, which predate the convention, as « Pas de résumé pour cette version. » with their
      changelogs behind the toggle. Unfolding shows all three under their own version headings. With
      the window trimmed back to a single version the dialog is byte-for-byte what it was before this
      change: no caption, no version heading. Full-screen on 390px in both states.
- [x] **Regression** — dashboard alert stack, settings page, full E2E suite (65 passed, 1 skipped;
      re-run on 2026-08-22 for the pill: 65 passed, 1 skipped).

Only possible on the production host, after `bootstrap-vm.sh` (see §10):

- [x] **A real update installed end-to-end from a published release, data intact after the swap** —
      2.0.0 → 2.1.0 on 2026-08-20. The archive verified against its `SHA256SUMS`, `current` repointed
      to `releases/2.1.0`, PM2 back online on 2.1.0, and `.env.local`, `uploads/` and the database
      still linked into `data/` (rule 25b held: no session was lost and no secret regenerated). The
      run also **exposed the rule 28 defect**: the helper was tree-killed at the restart and never
      wrote `done`, so the status stayed on `restarting` and the operator's overlay never closed.
- [ ] A deliberately broken release rolled back automatically on the real host. **Blocked until the
      rule 28 fix ships**: on the version installed today the helper does not survive the restart,
      so there is nothing left alive to roll anything back.
- [ ] The WordPress plugin updating itself from the WordPress admin.

## 8. Out of scope

- Automatic (unattended) updates — every install stays an explicit operator decision.
- Downgrade / install-an-arbitrary-version from the UI. Rollback exists only as the automatic
  recovery of a failed update; going back further is a documented manual procedure.
- Signing the archive (minisign/cosign). Decided against for now — see §9.
- Automatic database restore after a failed update.
- Multi-instance / staging-environment orchestration. GuestFlow is single-instance.
- A push notification when a version is published (the infra exists — `web-push` — but the
  dashboard alert covers the need; can be a follow-up).
- The WordPress plugin's own update path — separate spec,
  [wordpress-plugin-self-update.md](https://github.com/adn-dev-adrien/guestflow-wordpress/blob/main/specs/site/wordpress-plugin-self-update.md).

---

## 9. Open questions

Resolved 2026-08-20 with the user before writing this spec:

- **Q: What becomes of the self-hosted runner and `deploy.yml`?**
  A: **Removed entirely.** Builds run only on GitHub-hosted runners; production makes outbound
  calls only. This is the whole point of the spec.
- **Q: How is the downloaded archive verified?**
  A: **SHA-256 published by CI** in the release's `SHA256SUMS`, over HTTPS, with a hard allowlist
  of source hosts and of the repository. Honest limitation: this protects against corruption, a
  truncated download and CDN-level tampering, **not** against someone who has taken over the
  GitHub account and publishes a malicious release. Minisign signing with a key held outside
  GitHub was offered and declined for now; it remains the natural hardening step if the threat
  model changes. **Amended 2026-10-28:** the threat
  model did change — the fleet console installs releases in the process that holds the licence key —
  so rules 40 (install scripts isolated from secrets) and 41 (optional Ed25519 signature of
  `SHA256SUMS`, enforced once a public key is configured) were added.
- **Q: Release channel?**
  A: **Tag `vX.Y.Z` on `master` via a `release/vX.Y.Z` PR**, sowel-style. The permanent `release`
  branch disappears.
- **Q: The WordPress plugin, currently pushed by the same workflow?**
  A: **Native WordPress auto-update.** GuestFlow serves an update manifest that the plugin polls,
  so the plugin updates from the WordPress admin like any other plugin. The update engine never
  gets Docker access — handing the Node process a Docker socket would mean handing it root on the
  VM, which is exactly the kind of power this spec is removing.

Still open, to settle during implementation:

- Q: Does the production VM still have the build toolchain (`python3`, `make`, `g++`) needed for
  the `better-sqlite3` from-source rebuild once the runner is gone?
  - A (2026-08-20): **yes** — `python3`, `make`, `g++` and `cc` are all present. The 2.0.0 install
    rebuilt `better-sqlite3` from source on the host and it loads (ABI 137, Node 24.19).
- Q: Which system user owns `~/guestflow` and the PM2 daemon on the new Proxmox VM?
  - A (2026-08-20): **`<operator>`** (the operator's own login account), on host `<prod-host>`. The app, PM2 and the whole
    update path run as that user; no `sudo` anywhere in it.
- Q: Does the release archive carry `scripts/`, which the README tells the operator to run from
  `~/guestflow/current/scripts/bootstrap-vm.sh`?
  - A (2026-08-20): it did not — the first install needed the script copied over by hand. Fixed in
    `release.sh`; the path is real from the next release on.

---

## 10. Implementation progress

| Phase | Content | Status |
|---|---|---|
| 1 | Versioning + `appVersion` + `/api/system/version` + hourly check | ✅ |
| 2 | Release workflow (GitHub-hosted) + `release.sh` → tar.gz + `verify` gate | ✅ |
| 3 | `/guestflow-release` skill + CLAUDE.md / README rewrite | ✅ |
| 4 | Update engine: staging (download/verify/extract/install/backup) | ✅ |
| 5 | Helper `apply-update.sh`: swap, restart, verify, rollback + `bootstrap-vm.sh` | ✅ |
| 6 | UI: dashboard alert, dialog, overlay, settings section | ✅ |
| 7 | Removal: `deploy.yml` deleted, `release` branch retired | ✅ |
| 7b | On the host: `bootstrap-vm.sh` run, runner uninstalled and deregistered | ✅ 2026-08-20 |
| 8 | Rules 28 / 30b: the helper leaves the PM2 process tree, and a boot concludes an abandoned swap | ✅ 2026-08-20 |
| 9 | Top-bar version badge replacing the `prod <sha>` pill (§6.5, rule 20b) | ✅ 2026-08-20 |
| 10 | The update offer becomes a visible `HeaderPill` in the bar (§6.5, rule 20b) | ✅ 2026-08-22 |
| 11 | The dialog shows the whole installed → target span, not just the target (rules 12b, 20d) | ✅ 2026-08-22 |

**Done in production on 2026-08-20**, in this order, with a verified off-host backup taken first:
layout migrated (`current/` → `releases/1.0.0` + symlink, uploads moved to `data/uploads`), the app
checked still serving on the old version, then v2.0.0 downloaded, SHA-256 verified, installed and
swapped in. The host now reports `selfUpdateSupported: true`, `data/` resolves to `~/guestflow/data`,
and the hourly check has run against the real GitHub API — seeing 2.0.0 published, parsing its notes
into five sections, and correctly offering no update since it matches the installed version.

The GitHub Actions runner was stopped, uninstalled and deregistered the same day: **0 runners on the
repository, 0 systemd units, credentials removed from disk.**

### Amendment — 2026-08-22, the release note nobody could read

2.2.0 shipped a CHANGELOG section of roughly a hundred lines — accurate, well argued, and the wrong
artefact for the moment it is read in. The update dialog puts it between the operator and the
« Installer » button, and prose at that length is not read: it is skipped, which is worse than a
short text, because a skipped migration warning is indistinguishable from an absent one.

Rule 20c is the answer: the release carries a `### Summary` block of at most six short lines, written
in French at release time, and the dialog shows that and folds everything else behind a toggle. The
detail is not lost — it is one click away, and it is still the release body on GitHub.

Two things make the rule hold rather than drift. The digest is **scaffolded as a TODO** by
`--release`, so a release that forgets it fails loudly instead of quietly shipping nothing; and it is
**checked by the same function** in the workflow, in the skill and in the unit suite, so the three
cannot disagree about what « short enough » means.

### Amendment — 2026-08-20, after the first real update

`2.0.0 → 2.1.0` was the maiden voyage of this engine and it did the hard part correctly: verified
archive, wired persistent paths, swapped release, healthy boot on the new version. It then hung, and
the operator was left staring at a progress overlay that could not be dismissed or reloaded away.

The cause was a single wrong assumption in rule 28 — that a detached child *is* a child no longer.
PM2's `treekill` follows PPIDs, `setsid(2)` does not change the PPID, and the helper was killed by
the very restart it had asked for, one line into it. Two changes came out of it: the helper now
leaves the tree for real (`setsid --fork`, rule 28), and the application no longer depends on the
helper being alive to reach a terminal status (rule 30b).

Worth stating plainly, because it is the part that was not visible on screen: for as long as the
helper died at every restart, **rule 31's automatic rollback did not exist on this host**. The 2.1.0
update looked fine only because the new version booted. Had it not, nothing would have put 2.0.0
back. Per rule 35 the engine that runs is the one already installed, so this fix protects the update
*after* the one that ships it — 2.1.0 → next is still run by 2.1.0's helper, and its outcome is
concluded by 30b in the version that boots.

### Amendment — 2026-08-22, the offer nobody could see

The top-bar affordance shipped on 2026-08-20 was an `IconButton`: a primary-tinted glyph next to the
version, no background, no count. Tested, documented, and — reported by the operator two releases
later — effectively invisible. Not hidden by a bug: hidden by weight. A bare icon in a white bar
next to a wordmark, a search field and a magnifier is read as chrome, and chrome does not get
clicked.

The fix is a shape, not a mechanism: the same click, the same dialog, the same rule-20b behaviour,
rendered as a tinted counted pill (§6.5). It is Sowel's header grammar, ported deliberately — its
update indicator solves this exact problem in this exact position — with the colour changed, because
in the « Maison » palette red means something went wrong and a published release is not that.

The pill lives in a generic `HeaderPill` rather than inside `AppVersionBadge`, so the second top-bar
indicator, whenever it comes, is a props call and not a second opinion on what a bar indicator
looks like.

### Amendment — 2026-08-22, the versions nobody was told about

The dialog answered « what changes for me? » with the notes of the target release, and only those.
That is the right answer exactly when no release was skipped. It was already wrong in production:
2.1.0 and 2.2.0 went out four hours apart on 2026-08-20, and an operator who postponed the first one
was offered 2.2.0 with 2.1.0's changelog nowhere in the application — published on GitHub, which is
precisely where an operator does not go before clicking « Installer ».

Rules 12b and 20d fix the shape of the question rather than the wording of the answer: the poll reads
the release *list* instead of `/releases/latest`, and the payload carries the whole span between the
installed version and the target. The extra HTTP cost is zero — it is the same single call, one page
instead of one object — and the target is still chosen exactly as `/releases/latest` chose it, assets
included, so a broken publish still offers nothing rather than falling back to an older version.

No cap on the number of versions listed: a digest is at most six lines, and an operator four releases
behind is the one who most needs to read all four. What is bounded is the *fetch* window, and when it
does not reach back far enough the dialog says so — a list that silently starts in the middle is
worse than one that admits where it stops.
