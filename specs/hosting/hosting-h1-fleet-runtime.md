# Hosting H1 — the console runs the fleet: provisioning, routing, backups, updates, monitoring

| Field | Value |
|---|---|
| **Status** | Implemented |
| **Branch** | `feature/hosting-h1-fleet-runtime` (from `inte/plugins`) |
| **Created** | 2026-10-08 |
| **Author** | Adrien |
| **Related PR** | — (target `inte/plugins`) |
| **Parent study** | [`docs/rapports/plugins-inventory.md`](../../docs/rapports/plugins-inventory.md) — D3, D5, §9, phase H of §12 |
| **Console** | [`specs/hosting/control-plane-plans-and-access.md`](control-plane-plans-and-access.md) — the manual steps of rules 7, 20–22 become automatic here |
| **Summary for review** | [`docs/specs/2026-10-08-hosting-h1-fleet-runtime.html`](../../docs/specs/2026-10-08-hosting-h1-fleet-runtime.html) |

---

## 1. Context

D3 decided that each customer gets one GuestFlow process, behind a thin control plane. The console (C1–C3)
already handles several things:
- it signs licences and creates the first administrator;
- it bills, exports and erases;
- it routes the common login page.

Everything that touches the host is still a ticked box « À faire à la main jusqu'à la phase H »
(`control-plane/server/src/controllers/customersController.js`):
- the instance directory, its key and its database;
- the process;
- the proxy route and the certificate;
- stopping, restarting and renaming.

The fleet view hard-codes `version: null, process: null, lastBackup: null`. Nothing backs the databases
up. Updates are still the instance's own button (`/api/system/update/*`), which a hosted customer must
not press. Each customer must also configure an SMTP server before any email leaves, the heaviest
setting of a new install.

## 2. Goal

The operator creates, stops, restarts, renames, updates and erases a customer from the console. None of
these needs a shell. Every database is continuously backed up, and a restore is tested every week. The
operator is told before a customer notices a problem. A new customer sends emails on day one without
configuring anything.

## 3. Functional rules

### 3.A Decisions taken for this phase (2026-10-08)

These are the recommended options, taken under the owner's instruction to run the plan through.

- **H-D1 — systemd.** Hosted instances run as systemd units: one template `guestflow@.service`, a
  memory limit per instance, restart on failure. PM2 stays for self-hosted installs such as Solio
  today.
- **H-D2 — Caddy.** Caddy is the proxy, with one site file per instance (`<slug>.<domain>`). Caddy
  obtains certificates automatically. The console reloads Caddy after each change.
- **H-D3 — Litestream.** Litestream streams every database to EU object storage (S3 API). Restores are
  done by the console.
- **H-D4 — releases shared on the host.** Releases are unpacked once per host
  (`<root>/releases/<version>`) and shared by every instance. An instance runs the version written in
  its environment file.
- **H-D5 — a platform SMTP.** The platform sends from its own domain, with the gîte's address as
  Reply-To. A customer who configures their own SMTP uses it instead.
- **H-D6 — drivers.** Every host action goes through a driver: `process`, `proxy`, `backup` and
  `mail`. Each driver has a `local` implementation for development and the test suites (child
  processes, no proxy, a backup into a local folder), so the whole lifecycle runs on a laptop and in
  CI.

### 3.B Provisioning and lifecycle

1. Creating a customer runs, in order and automatically:
   1. the directory `<CP_INSTANCES_ROOT>/<slug>/` with `data/`, `uploads/` and `env` (mode 600);
   2. an encryption key and a session secret, generated;
   3. a free port taken from `CP_PORT_RANGE`;
   4. the database initialised by starting the instance once;
   5. the process unit, enabled and started;
   6. the proxy site, then a reload;
   7. a health check `GET https://<slug>.<domain>/api/version` (`/api/version` on the local port with
      the `local` driver);
   8. the backup replica added.

   The licence step and the first-admin step are unchanged. Each step is shown live on the customer's
   page.
2. A failed step stops the sequence. It shows the step's error and offers « Reprendre » from that step.
   Every step is idempotent, so resuming after a partial run never duplicates anything.
3. Deprovisioning (`deprov-stop`) stops and disables the unit. It replaces the proxy site with the
   static page « Cet espace a été fermé » and keeps the backup replica until the erasure of control-plane
   rule 20.
4. Reactivating (`restart`) re-enables the unit and restores the proxy site.
5. Renaming (`rename`) moves the directory, starts the unit under the new slug, and adds the new site.
   The old address answers 301 to the new one for 90 days.
6. Erasure (control-plane rule 20) also deletes the unit, the site, the replica and the environment
   file.
7. All the steps of control-plane rules 7, 20, 21 and 22 that were `manual` become `auto`. The « À
   faire à la main » hints disappear.

### 3.C Releases and updates

8. **A release is installed on a host once.** It is downloaded with its `SHA256SUMS`, verified,
   unpacked to `<root>/releases/<version>/`, and its dependencies are installed there. The console page
   « Versions » lists the installed releases and the number of instances on each.
9. **On a managed instance (`GUESTFLOW_MANAGED=1`), updating is the operator's job.**
   - `POST /api/system/update/start` answers 403.
   - Réglages › Système shows the version with « Mises à jour gérées par l'hébergeur » and no button.
10. **The operator updates one customer, a selection, or the whole fleet**, one instance at a time:
    1. snapshot the database (a backup is forced first);
    2. switch the version;
    3. restart;
    4. check health within 60 s.

    A failed health check rolls that instance back to its previous version, and the fleet update stops
    there with the error shown.
11. **Plugin updates (phase 4) can be pushed the same way**, per plugin, to the instances that have it
    installed.
    - *Wired 2026-10-18 (console review M2/nit):* the versions offered are the console registry's
      published, not withdrawn, versions (newest first); « Versions › Plugins » shows each installed
      plugin with what the instances run (« 1.0.1 × 2 ») and pushes after a confirmation. For each
      instance that has the plugin at another version, one at a time: stop, snapshot, then the
      instance's own `server/scripts/switch-plugin-package.js` (of the release it runs) checks the
      registry's package file and SHA-256 like a download, unpacks it, points `current` at it and
      records the update in its `plugins` row; restart; the health check asks
      `/api/version?plugin=<id>` that the plugin loaded at that version. A failure puts the
      snapshot's database back, `--sync` makes `current` follow the row again, and the push stops.
    - *Amended 2026-10-18 (second review of PR #701):* only instances whose version is older than
      the pushed one are reached — never a downgrade (rule 30); a version that rolled back is never
      the default (rule 31); the health check carries the instance's proxy secret (rule 33).

### 3.D Backups

12. Every instance database is replicated continuously: Litestream, WAL shipping, with a snapshot every
    24 h kept for 30 days. The uploads folder is synced every night to the same storage.
13. **Every Sunday the console restores each customer's latest backup into a temporary folder.** It
    runs `PRAGMA integrity_check`, counts the reservations, and records `lastBackupVerifiedAt`. A failed
    restore is an alert.
14. The customer page offers « Restaurer à une date ». The operator picks a point in time within the
    retention, and the console:
    1. stops the instance;
    2. keeps the current database aside as `guestflow.db.before-restore-<ts>`;
    3. restores;
    4. restarts and checks health.

### 3.E Fleet view and monitoring

15. **The fleet view shows real values.** Each customer row shows its version, its process state (from
    the driver), its last replicated backup, its last verified restore, its disk use and its
    certificate expiry.
16. **A probe runs every minute and raises console alerts.** These use the existing alerts table and
    page, plus an email to the operator:
    - instance down for 3 minutes in a row;
    - backup older than 1 h;
    - a weekly restore that failed;
    - host disk above 85 %;
    - a certificate expiring within 14 days;
    - memory above 90 % of the unit's limit.

    An alert closes itself when the condition clears.
17. **Each alert is sent once.** It is repeated every 24 h while it stays open, never every minute.

### 3.F Email without configuration

18. **A managed instance without its own SMTP sends through the platform**, with no setting and no
    customer action:
    - `From: "<Nom de l'entreprise>" <noreply@<platform domain>>`;
    - `Reply-To: <company email>`.

    Provisioning writes the platform SMTP into the instance environment (`GUESTFLOW_PLATFORM_SMTP_*`).
19. **Paramètres › Emails shows « Envoi par la plateforme »** with one line explaining that replies go
    to the company address, and a « Utiliser mon propre serveur » expander for those who want it. A
    configured SMTP always wins.
20. **The platform counts sent emails per instance per day.** Above `CP_MAIL_DAILY_LIMIT` (default 300)
    it refuses with a clear error in the email history and raises an operator alert, which protects the
    shared sender's reputation.

**Edge cases:**
- Port range exhausted → creation stops at the port step, naming the range.
- The proxy reload fails → the previous proxy configuration stays live, and the step fails with Caddy's
  message.
- The object storage is unreachable → the instance keeps running; the « backup older than 1 h » alert
  fires.
- Restoring a customer while a fleet update is running → refused (409) until the update ends.
- A self-hosted instance (Solio today, not managed) → nothing changes: its update button, its PM2 and
  its SMTP stay as they are.

### 3.G Isolation and resilience (added 2026-10-17 after the review of PR #691)

21. **No customer reaches another, the console, or root.** Instances run as `guestflow-app`, never as
    the console's user `guestflow`; each one sees only its own directory (the others are hidden by
    its mount namespace), the releases read-only, and neither the console's directory nor Caddy's
    admin socket. Litestream runs as `guestflow-app` too. Its configuration is root-owned and written
    only by a root wrapper that accepts `c<id>=<instance database>` entries and nothing else; Caddy's
    admin API is a unix socket only the console's group opens. The console's root commands are these
    two wrappers.
    - *Second review, 2026-10-17:* each instance runs as **its own user** `gf-c<customer id>` (group
      `guestflow-app`), created by a third root wrapper with the unit's `User=` drop-in (the template
      runs as `nobody` and fails closed); Litestream as `guestflow-backup`; `/proc` shows each one only
      its own processes. Env files live in `/srv/guestflow/envs/` (0700), out of the instance's reach.
      Releases are group-readable and never group-writable; databases the console creates or
      replaces are 0660. The console never follows a link an instance planted, and forwarded headers
      are believed only with the secret header Caddy adds.
22. **A step cut short by a console restart becomes a failed step.** At start-up every step still
    « running » is marked failed (« Console redémarrée pendant l'étape. »), so « Reprendre » is
    offered instead of a customer blocked forever.
23. **One customer's failed erasure never stops the daily run.** It raises an alert, the other
    customers are erased, and it is tried again the next day.

### 3.H The operator's path without a shell (added 2026-10-18 after the console review)

24. **A lost invitation is never a dead end.** « Reprendre » on a failed « Premier compte
    administrateur et invitation » step gives the account, when nobody ever signed in to it, a new
    provisional password and sends the invitation again (« Nouvelle invitation envoyée à … »); an
    account that already served is left alone and the step says so. Once the step is done, the
    customer's page offers:
    - « Renvoyer l'invitation » — a new provisional password, only for an account never used
      (409 otherwise);
    - « Réinitialiser l'accès » — after a confirmation, a new provisional password for the account
      in any case, its second step turned off and recorded in its history.

    Both run the instance's own `create-first-admin.js --reissue unused|always`, send the email and
    are journaled; a failed send is shown (502) and nothing is claimed sent.
25. **A new instance starts with what the console knows.** Its environment carries, rewritten at
    every sync (so a rename moves them):
    - `GUESTFLOW_PUBLIC_URL=https://<slug>.<domain>` — the instance's public URL whenever none is
      typed in Réglages › Système, so « mot de passe oublié » and the email links work from day one;
      the field shows it as its default, and the rename checklist no longer lists it;
    - `GUESTFLOW_REGISTRY_URL=<CP_PUBLIC_URL>/registry/v1` and `GUESTFLOW_REGISTRY_PUBLIC_KEY` (the
      licence key that signs the index), only when the console has a licence key.

    At the creation step the establishment is seeded from the customer's record — name, contact
    email, billing address, VAT number — and the account's company is the customer's name. Only
    empty fields are filled: what the customer typed is never overwritten. The contact email gives
    the platform mails their Reply-To and lets push notifications be configured.
26. **Bootstrap generates the licence key.** When `CP_LICENCE_PRIVATE_KEY` is empty,
    `bootstrap-host.sh` writes an Ed25519 private key in base64 DER (PKCS8) into the console's
    environment and prints the public key (nothing to do with it: the console writes it into every
    instance). It never replaces a key in place. The runbook lists it with `.key` and
    `.directory-key` among what the owner keeps offline.
27. **The object storage keys are typed once.** `bootstrap-host.sh` takes them as
    `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` (and optionally `BACKUP_URL`, `BACKUP_ENDPOINT`,
    `BACKUP_REGION`) into the console's environment, their only source; `/etc/default/litestream` is
    rewritten from it at each run. rclone gets the same bucket and keys from the console: its remote
    is derived from `CP_BACKUP_URL` and configured through rclone's environment
    (`RCLONE_CONFIG_GFBACKUP_*`), so no `rclone config`. `CP_RCLONE_REMOTE`, when set, still wins.
28. **A release that failed is never the default.** A release that an update had to roll back and
    that no instance runs reads « En échec » on « Versions » (and « — en échec » in the target list).
    The default target is the newest release that did not fail, and no scope is preselected: « Toute
    la flotte » is a choice, « Mettre à jour » stays disabled until one is made.
29. **A crashed process is restarted from its page.** When the process failed (or runs without
    answering), the customer's « Hébergement » card offers « Redémarrer »: the env file is rewritten,
    the unit restarted (systemd's failure reset first, so a unit past its start limit restarts too),
    then health-checked, as the step « Processus redémarré » (retried from the step when it fails).
    A host alert about a customer links to that customer's page, on the home page and in the
    operators' email.
30. **A plugin push never downgrades** (added 2026-10-18, second review of PR #701). As on the
    instance (« Mettre à jour » accepts only a newer version), the push reaches only the instances
    whose version is older than the pushed one; a version older than or equal to what every instance
    runs is refused (400 `NOT_NEWER`). « Versions › Plugins » offers only the registry's versions
    newer than the oldest one running (« Aucune version plus récente au registre. » otherwise). The
    instance's `switch-plugin-package.js` refuses one too (exit 5), unless the installed package
    cannot run on its release (phase 4 rule 14): a plugin's migrations only move forward.
31. **A plugin version that failed is never the default.** A version that a push had to roll back
    and that no instance runs reads « — en échec » in the list; the default is the newest that did
    not fail. A version that answers but failed to load says so at once — « plugin linen 1.0.3 :
    chargement en échec » — without waiting out the 60 s.
32. **« Réinitialiser l'accès » ends the account's sessions.** Every reissue (rule 24) deletes the
    account's live sessions, like an admin's reset from the Users page (audit AUTH-1).
33. **`/api/version` says which plugin loaded only to the console.** The endpoint stays public, but
    `?plugin=<id>` is answered only for a request carrying the instance's proxy secret in
    `x-guestflow-health` (which Caddy never adds) — or, without a secret (self-hosted, development),
    one from the machine itself. Anyone else gets no plugin field: the endpoint never tells what is
    installed.
    > 2026-10-18 (final code review, low 5): the loopback exception is withdrawn, see rule 34.
34. **Without a proxy secret, `/api/version` gives no plugin field at all** (added 2026-10-18, final
    code review). On a self-hosted install behind a reverse proxy on the same machine, every visitor
    reaches the process from loopback, so « from the machine itself » let anyone list the installed
    plugins. Only the console asks `?plugin=`, always with the secret.
    > 2026-12-18 (security audit, low): an anonymous caller gets `{ version }` only. `env`, `commitSha`,
    > `commitShaShort` and `startedAt` go to a signed-in session (the Plugins page's restart probe) or to
    > a request carrying the secret header (the E2E restart probes send it); the update helper and the
    > console's health check read the status code and `version` only.
35. **Forwarded headers are believed only through a declared proxy** (added 2026-10-28, audit; a
    clarification of the existing behaviour, nothing changes in production). `trust proxy` is `false`
    unless `TRUST_PROXY_HOPS` is set to the number of trusted hops (Caddy in front: `1`). When
    `GUESTFLOW_PROXY_SECRET` is set, a request without Caddy's secret header also loses its
    `X-Forwarded-*` before Express reads them (rule 21). `TRUST_PROXY_HOPS` without the secret is
    allowed (a proxy that is the only way in) but is spoofable by anyone who can reach the Node port
    directly: the process now logs a `[security]` warning at boot. Covered by `tests/proxy-trust-config.unit.test.js`.
    **Reading of 2026-11-11 (shadow trial of 4.0.0):** the warning tells the operator exactly what to do — set
    `GUESTFLOW_PROXY_SECRET` in the server environment to a long random value (`openssl rand -hex 32`), make the reverse
    proxy send the same value in the `X-GuestFlow-Proxy` header on every request it forwards, restart — and that, behind a
    proxy which is the only way in, leaving it unset is a deliberate choice and the warning may stay.

36. **From is encoded by the mail library, never quoted by hand** (audit R2 N1, 2026-10-29). Both the platform sender and the operator SMTP pass `from: { name, address }`; a display name cannot rewrite the From address or the envelope sender. `smtpFromName` and `companyName` are refused above 120 characters or with a control character. Test: `tests/audit-r2-mail-from.unit.test.js`.

37. **A fleet update never revives a customer closed after it started, and the destructive steps take the customer's lock** (audit R6 F1, 2026-10-30). `eligible()` chooses the targets once; `updateOne` therefore re-reads the customer and its hosting row inside the customer's sequence lock. A customer archived, erased or without a port any more is marked `skipped` (« Client archivé entre-temps. ») and the fleet carries on (a plugin push goes through the same function). The deprovision export and the erasure run inside `provisioner.exclusive(customerId)`, so they cannot overlap a snapshot or a rollback of that instance; the deprovision stop stays outside the lock because it takes the same lock. Test: `tests/audit-r6-fleet-lifecycle-race.unit.test.js`.

38. **An archived customer is never served again by a retry, a rename, a restore or a second deprovision** (audit R7 F2, F3, F3b, 2026-10-30; review of PR #892 R1, H2, R2, 2026-10-30). The steps that serve the instance again — « Processus et route relancés depuis le dossier » (`restart`), « Processus redémarré » (`process-restart`) and the rename — offer no « Réessayer » on an archived customer, and the route refuses them with 409 `ARCHIVED`; inside the lock, `provisioner.restart`, `restartProcess` and `rename` re-read the customer and leave an archived or erased one untouched (a reactivation unarchives before it restarts, so it is unaffected). « Restaurer à une date » re-reads the customer once it holds the lock and refuses with 409 `ARCHIVED` when a deprovision stop queued before it has closed the instance: nothing is restored, started or replicated. A second deprovision of the same customer while one is running (another tab, or both queued behind a fleet item holding the lock) returns the page as it is: one export, one closing mail. While a deprovision of the customer is running — from its export to its stop, before `archivedAt` is set — « Changer l’adresse » and « Restaurer à une date » are refused with 409 `DEPROVISIONING` « Fermeture en cours. », before anything is written: a rename would otherwise move the closed space to a new address served with its full app, and a restore would replace the database the closing mail has just exported. Conversely, while a rename of the customer is in flight — from the moment « Changer l’adresse » or its « Réessayer » is accepted, including while it waits for the lock behind a fleet item and before its « rename » row exists — « Fermer l’espace » is refused with 409 `RENAME_PENDING` « Changement d’adresse à terminer d’abord. »: a rename that then failed would leave the old address routed to the closed customer's port, and that port goes to the next customer created. As a second line of defence, the erasure removes the route of every old address still reserved for the customer (`directory.aliasesOf`), not only the ones that hold a 301, so an erased customer's old address never serves another customer's space. Test: `tests/audit-r7-console-lifecycle.unit.test.js`. *Reading of 2026-11-05 (audit R24 verification R2):* since rule 52 the « rename » row exists, `running`, as soon as the rename is accepted; the in-memory count (`renaming`) now only covers the instant between the checks and that row, and « before its « rename » row exists » above refers to that instant.

39. **A reactivation or a cancellation never lands while an erasure is queued or running, and the erasure re-reads the customer inside the lock** (audit R8 N1, 2026-10-30). From the moment « Effacer maintenant » or the 04:00 scheduled erasure is accepted for a customer until it ends — including while it waits for the customer's lock behind a fleet item, and while it runs (the replica purge can take seconds) — « Réactiver » and « Annuler l’effacement » are refused with 409 `ERASING` « Effacement en cours. », before anything is written: otherwise the reactivation would unarchive, drop the export and reissue the licence, and the cancellation would answer « Effacement annulé », while the erasure then deletes everything irreversibly. The mark is a count, so two overlapping erasures cannot clear each other. As a second line of defence, once it holds the lock the erasure reads the customer again and does nothing when it is no longer archived or already erased, and the scheduled erasure also does nothing when its date has been cleared or moved later meanwhile (a reactivation followed by a new closing gives a new date and a fresh export link; such a customer is not counted as erased). A second « Effacer maintenant » queued behind the first finds the customer erased and answers `{ erased: true }`, as the first one does, so the page goes home; one that finds the customer no longer archived is refused with 409 `NOT_ARCHIVED` « Seul un client archivé peut être effacé. ». Test: `tests/audit-r8-console-erase-lock.unit.test.js`.

40. **« Réessayer » on a failed closing mail never sends a dead link** (audit R9 N1, 2026-10-30). The « Lien d’export envoyé » step (`deprov-email`) fails when the first send fails (an SMTP outage), and its « Réessayer » stays offered on the archived customer. While an erasure of the customer is queued or running (rule 39), that retry is refused with 409 `ERASING` « Effacement en cours. », before anything is sent. Otherwise it runs inside the customer's sequence lock and reads the customer again: an erasure accepted while the retry waited for the lock marks the step failed « Effacement en cours : aucun lien envoyé. » and sends nothing, because the erasure deletes the archive right after. A customer reactivated meanwhile (« Réactiver » does not take the lock; it drops the export and clears the `deprov-*` steps) gets neither a mail nor an export, and neither does a step another retry already sent (two tabs): the retry re-checks under the lock that the customer is still archived and the step still failed, and otherwise does nothing. When the latest link has expired or its archive file is gone (the daily purge, rule 20 of control-plane-plans-and-access), a fresh export is produced first — the instance database is still there until the erasure — with a new token valid 30 days from that day, journaled « Nouvel export produit : l’ancien lien avait expiré »; the mail carries the token that export returned, so the dead token is never mailed. With no database left, the step fails « Lien expiré et base introuvable : aucun export à envoyer. », and a failed fresh export fails it « Nouvel export en échec : aucun lien envoyé. ». The mail, first send or retry, writes the link's real last day (« téléchargeable jusqu’au JJ/MM/AAAA inclus »), never a fixed « pendant 30 jours ». Test: `tests/audit-r9-console-export-link.unit.test.js`.

41. **A fresh export mailed by a late « Réessayer » never outlives the erasure** (audit R10 N1, 2026-10-31; amends rule 40's « valid 30 days »). On an archived customer whose erasure is scheduled, the fresh export's link expires on the earlier of « that day + 30 » and the day before `eraseAt`: the erasure deletes the archive and expires the link (`dropExports`), so the mailed « téléchargeable jusqu’au JJ/MM/AAAA inclus » is the true last day. A retry on day 80 of the 90 promises day 89, not day 110. A retry close to the erasure gets a link that ends the day before it, however short (on the last day before the erasure, a link valid that day only): no minimum term is enforced and `eraseAt` is never pushed back to make room for one. From `eraseAt` on (the erasure not run yet, or waiting for a stopped process), a retry can never succeed, so the step offers no « Réessayer »; a retry sent anyway (a page left open) sends nothing and produces no export, and the step fails « Effacement prévu le JJ/MM/AAAA : aucun lien envoyé. » on the erasure day itself, « Effacement dû le JJ/MM/AAAA : aucun lien envoyé. » once that date is past. With the erasure cancelled (« Annuler l’effacement »), the link keeps its 30 days. The first closing is unchanged (its link, D+30, always precedes D+90). Test: `tests/audit-r10-console-export-link.unit.test.js`.

42. **A fresh export that fails on retry never reopens the finished closing** (audit R10 N2, 2026-10-31; amends rule 40's failure wording). The closing of an archived customer is complete, so the retry's export failure is recorded on the « Lien d’export envoyé » step alone, « Nouvel export en échec (<reason>) : aucun lien envoyé. », and that step keeps its « Réessayer ». « Export complet » (`deprov-export`) keeps its last successful export row, and the journal gets no « Déprovisionnement interrompu » line: before, the step turned red with a « Réessayer » that called the deprovision and always answered 409 « Client déjà archivé. ». Test: `tests/audit-r10-console-export-link.unit.test.js`.

43. **An export archive belongs to one link, and a file a valid link points at is never deleted** (audit R11 N2, 2026-11-01). The archive is named `<slug>-<day>-<12 hex>.tar.gz`: before, two exports of one customer on the same Paris day wrote the same file, so closing, reactivating and closing again the same day gave the new link the old row's path, and the next morning's purge of the expired old row deleted the live archive (the link answered 410 « Ce lien a expiré. » with 29 days left, « Lien d’export envoyé » still green, and nothing to retry). The daily purge (`purgeExpiredExports`) and `dropExports` (reactivation, erasure) still expire every link they cover, but delete a file only when no link valid today or later points at it, so rows written before the names were unique, or a slug taken again by another customer, cannot lose an archive either; the purge journals « Archive d’export supprimée (lien expiré) » only for a file it deleted. The suffix stays on disk: the download (`GET /exports/:token`) serves the file as `<slug>-<day>.tar.gz`. Test: `tests/audit-r11-console-export-archive.unit.test.js`.

44. **A late « Réessayer » that crosses midnight into the erasure day mails nothing** (audit R11 note, verified 2026-11-01; amends rule 41). The retry checks the erasure date before the fresh export, but the link's end date is computed after it, and a large space can take minutes: a retry on the eve of the erasure that ends after midnight produced a link expiring the day before, already dead, and mailed it. When the fresh link would end before today, `exportForDeprovision` deletes its archive and records nothing: no export row (so it never becomes the latest export), and « Export complet » (`deprov-export`) keeps its last real export, detail and time. The mail is not sent, nothing is journaled as produced, and the step fails « Effacement prévu le JJ/MM/AAAA : aucun lien envoyé. » (« dû » past that date), with no « Réessayer » (rule 41). Test: `tests/audit-r11-console-export-archive.unit.test.js`.

45. **A rename waits for the one before it, and the console never loses an instance** (audit R22 N1, N2, 2026-11-04). While a rename is unfinished (in flight or its step not `ok`), « Changer l’adresse » is disabled with the hint « Changement d’adresse à terminer d’abord. » (`actions.rename` false, `actions.renameHint`) and the route answers 409 `RENAME_PENDING` before anything is written; only « Réessayer » goes on. `directory.aliasesOf` lists the slug last left first (`until DESC, rowid DESC`), so a retry and `servedSlug` start from the directory the instance is really in, even after two renames on one day. `provisioner.rename` fails with « Dossier de l’instance introuvable. » when the customer has a port and its directory is neither at the old slug nor at the new one, with no redirect set; « Aucune instance à déplacer » is only for a customer with no port yet. The creation's first step (`dir`) refuses with « Une base de données existe déjà à cette adresse. » when a database is already there, and nothing further runs until it is gone; `create` skips that step once `ok`, so resuming later steps is unaffected. While that step is not `ok` and a database sits at the customer's address, the database is someone else's: « Déprovisionner » is disabled with the same message (`actions.deprovision` false, `actions.deprovisionHint`) and the route answers 409 `ADDRESS_HELD` before any export, mail or stop; « Changer l’adresse » stays offered as the way out, and `provisioner.rename` moves neither the directory nor the env file unless the `dir` row is absent or `ok`. With the database still at the old address it sets no redirect and the controller keeps no alias, so the occupant's route stays and this customer's later erasure does not remove it; the step reads « Aucune instance à déplacer ; adresse occupée, aucune redirection. », and « Reprendre » then finishes on a clean database at the new address. `directory.addAlias` replaces its row, so an address taken back and left again gets a new rowid and still reads as the slug last left. *Why:* one failed host step followed by the rename the page still offered recorded success on a directory nobody had moved. The console then lost the instance: a deprovision skipped the export and left the unit running, an erasure reported as done left the database in place, and the next customer of the freed address opened the first customer's guest data. Test: `tests/audit-r22-console-rename.unit.test.js`.

   _Accepted residue (audit R24 F6, 2026-11-05): while a rename stays failed, the daily licence is written to the new address, which has no directory, so the `licence` row fails and the file at the old address is not renewed; after 7 days the space is read-only until « Réessayer » finishes. No data is lost, and the console alerts on the rename and the licence from the first minute. No code: the repair is « Réessayer »._

46. **« Restaurer à une date » waits for an unfinished rename** (audit R23 C1, 2026-11-05). While a rename is unfinished (rule 45), `hosting.canRestore` is false and `fleet.restore` answers 409 `RENAME_PENDING` « Changement d’adresse à terminer d’abord. » before any work; `restoreVerifier.swap` reads the same state again inside the customer's lock, so a restore waiting behind the lock stops before any host step when a rename was sent meanwhile. *Why:* the restore works on `c.slug`, the new address, while the instance still runs from the old directory. It created a new database at the new address, left the live one untouched, answered « Base restaurée », and its folder then blocked every « Réessayer » on the rename. Test: `tests/audit-r23-console-lifecycle.unit.test.js`.

47. **A blocked rename keeps the running unit** (audit R23 C1, 2026-11-05). `provisioner.rename` checks that the new address has no directory **before** `process.remove`: « Le dossier … existe déjà. » leaves the old unit running and its route in place, and the same « Réessayer » finishes once the directory is gone. *Why:* the check came after the removal, so every blocked retry took the customer offline with no console action left to repair it. Test: `tests/audit-r23-console-lifecycle.unit.test.js`.

48. **A customer held off an address has no path into that directory or database** (audit R23 C2, 2026-11-05; extends rule 45 from deprovision and rename to every other path). `customers.spaceSlug(c)` is `null` while the database at the address is someone else's (rule 45's state), else `servedSlug(c)`; `customers.spaceFacts(c)` reads the facts through it. Held: `issueLicence` writes nothing, stamps no `licenceIssuedAt` and records the `licence` row `failed` with « Une base de données existe déjà à cette adresse. »; the modules controller gets no facts, as for a space it cannot read, so no erase line, no erase order, no seed and no acknowledgement; `support.state` answers unavailable with the same message, `support.request` 409 `UNAVAILABLE`, `support.link` 409 `NOT_OPEN`; `readDirectory` skips the customer; the fleet page counts nothing. Creation is not judged against the database (rule 45 and its « address freed » path need to reach this state), and once the customer leaves for a free address or the database is gone, every path works again. *Why:* the daily licence pass replaced the occupant's licence with one carrying its slug and this customer's plan, which lifted the occupant's read-only; the modules page offered to erase the occupant's data, on the occupant's labels; the support page minted a sign-in link into the occupant's space and journaled it here; and the login directory filed the occupant's accounts under this customer's company name. The console offers no licence download either (`actions.downloadLicence` false). Test: `tests/audit-r23-console-lifecycle.unit.test.js`.

   _Accepted residue (audit R24 F7, 2026-11-05, from reading, not run): `login.remembered` still resolves a remembered address by slug, so a browser that remembers the occupant's address reads the held customer's company name on the shared login page, then goes to the occupant's own login. No account or data is reached; only `readDirectory` is stopped by this rule._

49. **A rename never lands on an occupied directory** (audit R23 C3, 2026-11-05). `renamePreview`, and so `rename`, refuse an address whose directory exists, with the same message as a taken address (« Adresse déjà utilisée par un autre client, y compris archivé. »), before anything is written. Only the rename judges this: creation stays as rule 45 says, and a held customer leaving goes to a free address. *Why:* an alias lapses after 12 months while a directory can still sit at its address. A healthy customer could rename onto it, lose its unit and stay failed on every retry. Rule 47 remains the net for a directory that appears between the preview and the move. Test: `tests/audit-r23-console-lifecycle.unit.test.js`.

50. **A fleet update steps over an unfinished rename, and fleet reads follow the address that answers** (audit R23 C4, 2026-11-05). Under the customer's lock, `updateOne` sets the item `skipped` with « Changement d’adresse à terminer d’abord. » and carries on to the next instance, in flight or failed alike; no driver call runs for that customer, the release is not marked rolled back and the update ends « Terminée ». `pluginPushView`, `pushPlugin` and `catalogue.analyse` read `spaceFacts(c)`: an unfinished rename is read at its old address, so its plugins are counted and grandfathered, and a held customer (rule 48) reads as unreadable. *Why:* the update acted on the new address, failed its snapshot, and one customer's failed rename stopped the whole fleet and could mark a healthy release « En échec » (rule 28). Test: `tests/audit-r23-console-lifecycle.unit.test.js`.

51. **No support sign-in link on an archived customer** (audit R23 C5, 2026-11-05). `support.link` answers 409 `UNAVAILABLE` « Client archivé. », as the state already says, and journals nothing. *Why:* the journal recorded an opening that could not happen, since the address serves the closed page. Test: `tests/audit-r23-console-lifecycle.unit.test.js`.

52. **A rename is recorded before the address moves** (audit R24 F2, 2026-11-05). `customers.rename` writes the `rename` row `running` before `setSlug`, so a rename still waiting for the customer's lock (rule 38) is no longer only in memory: a console restart in that window turns it into a failed step (`recover`), with « Réessayer », `actions.rename` and `actions.deprovision` false and `servedSlug` on the old address, as rule 45 expects. *Why:* slug and alias were written at once and the row only once the host step held the lock; a restart then showed the new address with nothing pending, so « Déprovisionner » closed a space it had not exported and an erasure reported as done left the old database and its running unit behind. Test: `tests/audit-r24-console-lifecycle.unit.test.js`.

53. **No licence download for a held customer** (audit R24 F3, 2026-11-05; completes rule 48). « Télécharger la licence » is shown only when `actions.downloadLicence` is true, and `GET /api/customers/:id/licence` answers 409 `ADDRESS_HELD` « Une base de données existe déjà à cette adresse. » for a held customer. *Why:* the flag existed but the page never read it and the route still served a licence carrying the occupant's address and this customer's plan; copied by hand into the occupant's directory, it would lift the occupant's read-only. Tests: `tests/audit-r24-console-lifecycle.unit.test.js`, client `CustomerPage.licence-download.test.jsx`.

54. **A closed customer resumes no creation step** (audit R24 F4, 2026-11-05; extends rule 38). On an archived customer a failed creation step offers no action, like the steps that serve the instance, and `stepAction` answers 409 `ARCHIVED` « Client archivé : réactivez-le d’abord. » before journaling anything. *Why:* « Reprendre » stayed offered, the click did nothing (the sequence stops on an archived customer) and journaled « Création reprise ». Test: `tests/audit-r24-console-lifecycle.unit.test.js`.

55. **The probe measures the address that answers** (audit R24 F5, 2026-11-05). `probeCustomer` reads the instance at `customers.servedSlug(c)`: during an unfinished rename, the old address that still runs. Unit state, health, memory, backup, certificate, disk and mail count are those of that instance. *Why:* it read `c.slug`, the new address with no unit yet, and raised a false « ne répond plus » beside the true rename alert. Test: `tests/audit-r24-console-lifecycle.unit.test.js`.

---

## 4. Architecture

### 4.1 Control plane (`control-plane/server/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `control-plane/server/src/utils/drivers/` | `control-plane/server/src/utils/drivers/index.js`, `control-plane/server/src/utils/drivers/process-systemd.js`, `control-plane/server/src/utils/drivers/process-local.js`, `control-plane/server/src/utils/drivers/proxy-caddy.js`, `control-plane/server/src/utils/drivers/proxy-none.js`, `control-plane/server/src/utils/drivers/backup-litestream.js`, `control-plane/server/src/utils/drivers/backup-local.js` | C | H-D6 |
| `control-plane/server/src/utils/` | `control-plane/server/src/utils/provisioner.js` | C | Idempotent step runner (rules 1–7) |
| `control-plane/server/src/utils/` | `control-plane/server/src/utils/releases.js` | C | Download, verify, unpack, list (rule 8) |
| `control-plane/server/src/utils/` | `control-plane/server/src/utils/fleetUpdater.js` | C | One-by-one update with snapshot, health, rollback (rules 10–11) |
| `control-plane/server/src/utils/` | `control-plane/server/src/utils/restoreVerifier.js` | C | Weekly restore check, point-in-time restore (rules 13–14) |
| `control-plane/server/src/tasks/` | `control-plane/server/src/tasks/probe.js`, `control-plane/server/src/tasks/weeklyRestore.js` | C | Rules 15–17 and 13 |
| `control-plane/server/src/controllers/` | `control-plane/server/src/controllers/customersController.js` | T | Steps become `auto`, resume, restore |
| `control-plane/server/src/controllers/` | `control-plane/server/src/controllers/fleetController.js` | C | Versions, fleet update, monitoring values |
| `control-plane/server/src/routes/` | `control-plane/server/src/routes/fleet.js` | C | Thin |
| `control-plane/server/src/database.js` | — | T | `instances` (port, version, unit state), `fleet_updates`, `backup_checks`, `mail_counters`, `host_redirects`, `host_alerts` — in their own block |
| `control-plane/server/src/utils/drivers/` | `control-plane/server/src/utils/drivers/mail-platform.js`, `control-plane/server/src/utils/drivers/exec.js` | C | The `platform` / `local` mail drivers; the one injectable way to run a host command |
| `control-plane/server/src/utils/` | `control-plane/server/src/utils/instanceEnv.js`, `control-plane/server/src/utils/health.js`, `control-plane/server/src/utils/sqliteBackup.js`, `control-plane/server/src/utils/hostAlerts.js`, `control-plane/server/src/utils/hostView.js` | C | Env file build/parse (mode 600); health polling; SQLite online backup and integrity check; alerts sent once then every 24 h; ready-to-render fleet columns |
| `control-plane/server/src/models/` | `control-plane/server/src/models/hostingModel.js` | C | The tables above |
| `scripts/` | `control-plane/server/scripts/dev-release.js` | C | A release directory built from the checkout, for development and the integration test |
| `control-plane/server/src/controllers/` | `control-plane/server/src/controllers/customersController.js`, `control-plane/server/src/controllers/customerModulesController.js`, `control-plane/server/src/controllers/supportController.js`, `control-plane/server/src/controllers/loginController.js`, `control-plane/server/src/controllers/catalogueController.js` | T | Rules 48–51: `spaceSlug` / `spaceFacts`, the one way into a customer's space; `renamePending` exported for the fleet and the restore |
| `control-plane/server/src/utils/` | `control-plane/server/src/utils/pluginInstaller.js` | C | Rule 11: the registry's published versions, and the instance's own switch script run on a package (install, `--sync` after a rollback) |
| `control-plane/server/src/controllers/` | `control-plane/server/src/controllers/customersController.js` | T | Rules 24, 25, 29: re-sent invitation, « Renvoyer l'invitation », « Réinitialiser l'accès », the establishment seed, « Redémarrer » |
| `control-plane/server/src/controllers/` | `control-plane/server/src/controllers/fleetController.js`, `control-plane/server/src/controllers/alertsController.js` | T | Rule 28: failed releases and the default target; rule 11: the plugin block, newer versions only and failed ones marked (rules 30–31); rule 29: alert links |
| `control-plane/server/src/utils/` | `control-plane/server/src/utils/instanceEnv.js`, `control-plane/server/src/utils/provisioner.js`, `control-plane/server/src/utils/drivers/index.js`, `control-plane/server/src/utils/drivers/backup-litestream.js`, `control-plane/server/src/utils/drivers/process-systemd.js`, `control-plane/server/src/utils/health.js` | T | Rules 25, 27, 29, 11: public and registry URLs in the env, the derived rclone remote, `reset-failed`, the plugin health check |

### 4.2 Instance (`server/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| `server/src/domains/settings/controllers/` | `server/src/domains/settings/controllers/systemController.js` | T | 403 on a managed instance; status says « gérées par l'hébergeur » (rule 9) |
| `server/src/domains/emails/utils/` | `server/src/domains/settings/utils/emailService.js` | T | Platform transport fallback, From/Reply-To, daily counter (rules 18, 20) |
| `server/src/domains/emails/utils/` | `server/src/domains/settings/utils/platformMail.js` | C | The platform sender's settings, the day's counter file `<data>/platform-mail.json`, the local outbox |
| `server/src/domains/settings/utils/` | `server/src/db/instancePaths.js` | C | `GUESTFLOW_UPLOADS_DIR`, `GUESTFLOW_LOCAL_ENV`: an instance's own files live outside the shared release (H-D4) |
| `server/src/domains/settings/utils/` | `server/src/domains/settings/utils/settingsResponse.js`, `server/src/domains/settings/models/settingsModel.js` | T | The `smtp.platform` block (rule 19); `smtpConfigured()` true when the platform sends |
| `server/src/index.js` | — | T | `GUESTFLOW_TLS_UPSTREAM`, `GUESTFLOW_LISTEN_HOST` behind Caddy; mounts `/api/version` |
| `server/src/domains/settings/controllers/` | `server/src/domains/settings/controllers/versionController.js` (C) | C | `/api/version` carries `version` (rule 10's check); `?plugin=<id>` adds that plugin's loaded version (rule 11), only for the console (rule 33) |
| `scripts/` | `server/scripts/create-first-admin.js`, `server/scripts/switch-plugin-package.js` (C) | T | `--company`, `--establishment`, `--reissue` (rules 24–25), sessions revoked on a reissue (rule 32); the pushed package switched, never downgraded (rule 30), or `current` synced (rule 11) |
| `server/src/domains/settings/utils/` | `server/src/domains/settings/utils/firstAdmin.js` | T | `reissue` and `seedEstablishment` (rules 24–25) |
| `server/src/plugins/` | `server/src/plugins/packageStore.js`, `server/src/plugins/host.js` | T | `installFile` (a package handed over on disk), `pluginHealth` (rule 11) |
| `server/src/domains/settings/models/` | `server/src/domains/settings/models/settingsModel.js`; `server/src/domains/settings/utils/settingsResponse.js` | T | `publicUrl()` falls back to `GUESTFLOW_PUBLIC_URL`; `smtp.derived.publicUrl` (rule 25) |

### 4.3 Client

- Console:
  - `CustomerPage` (live steps, resume, restore);
  - `FleetPage` (real columns);
  - `VersionsPage` (C, releases and fleet update).
- Console (2026-10-18): `CustomerPage` « Renvoyer l'invitation », « Réinitialiser l'accès »
  (confirmation), « Redémarrer » (rules 24, 29); `VersionsPage` failed releases, no preselected
  scope, the plugin block with the registry's versions and a confirmation (rules 28, 11).
- Instance:
  - `SystemSettings` (managed message; « URL publique » shows the hosting's address as its default,
    rule 25);
  - `EmailSettings` (platform state, own server expander).
- Component reuse: `StatusBadge`, `StatusCard`, `ConfirmDialog`, `PageActionBar`, `ErrorAlert`.

### 4.4 Host files

`deploy/hosting/` (C) holds:
- `guestflow@.service`;
- `Caddyfile` with its `sites/` import and the closed-space page;
- `deploy/hosting/litestream.yml` template;
- `guestflow-systemctl`, `guestflow-litestream-apply` + `guestflow.sudoers`: the only root commands
  the console may run — the instance units, and Litestream's configuration from checked entries;
- `litestream.override.conf`, `caddy.override.conf`: Litestream as `guestflow-app`, Caddy's admin
  socket directory;
- `guestflow-console.service` and `console.env.example`;
- `deploy/hosting/bootstrap-host.sh` (one-time host setup);
- `README.md`: the host runbook, which lists the owner's actions of §8.

## 5. Data model

The control plane's `instances` table gains:
- `port`, `version`, `previous_version`;
- `unit_state`, `last_backup_at`, `last_backup_verified_at`;
- `disk_bytes`, `cert_expires_at`.

New tables:
- `fleet_updates(id, target_version, scope, state, started_at, ended_at, error)`;
- `fleet_update_items`;
- `backup_checks`;
- `mail_counters(instance, day, count)`;
- `host_redirects(slug, customer_id, until)` — the 301 of a renamed address, removed after 90 days
  (added at implementation);
- `host_alerts(key, customer_id, kind, severity, text, opened_at, last_sent_at, closed_at)` — rules
  16–17 (added at implementation: the C-phase alerts are computed, not stored).

The `instances` table did not exist before H1: it is created with these columns (plus
`disk_measured_at`, `memory_bytes`, `memory_max_bytes`, `down_since`, `probed_at` for the probe).
`provisioning_steps` accepts the status `running` (table rebuilt once, rows kept).

The instance needs no schema change: the platform's daily count lives in
`<data>/platform-mail.json`.

## 6. UI / UX

See the summary page: a create sequence with live steps, the fleet table, the Versions page with fleet
update progress, and alerts.

Mobile: the fleet table becomes cards, and the step list stays vertical.

## 7. Test plan

**Control-plane unit tests:**
- each driver's file generation (systemd unit, Caddy site, Litestream config);
- the step runner: idempotence, resume after failure;
- port allocation;
- release verification (a bad hash is refused);
- fleet update rollback on a failed health check;
- probe thresholds, and an alert sent once then every 24 h;
- restore check;
- (2026-10-18) invitation re-sent and access reset (24), env and seed (25), bootstrap key and
  derived rclone remote (26–27), failed release not the default (28), process restart and alert
  links (29), plugin push with health check and rollback (11), never a downgrade (30), failed
  plugin version not the default (31).
- (2026-10-30) a fleet update skips a customer closed after it started (37); no retry, rename, restore or
  second deprovision serves an archived customer again, no rename or restore runs during a
  deprovision, no deprovision runs during a rename, and the erasure removes every reserved old
  address's route (38).
- (2026-11-04) a second rename waits for the first, the retry starts from the slug last left, a rename finding no
  directory for a live instance fails, and the creation stops on a database already at its address; a customer refused
  there cannot be closed on that database and leaves for a free address without touching it; an address taken back and
  left again the same day reads as the slug last left (45).

**Instance unit tests:**
- 403 on a managed instance;
- platform mail From/Reply-To;
- an own SMTP wins;
- the daily limit.

**Integration** (the `local` drivers, CI):
- create a customer;
- the instance answers;
- stop shows the closed page, then restart;
- update to a second release, with a failing release rolled back;
- backup and restore;
- erase.

## 8. Owner actions (cannot be coded)

- Buy the platform domain and set its wildcard DNS (`*.<domain>`).
- Rent the host (Hetzner CX33/43, EU).
- Open the EU object storage (Scaleway or Hetzner) for Litestream.
- Create the transactional email account and set SPF, DKIM and DMARC on the platform domain.
- Run `deploy/hosting/bootstrap-host.sh` once on the host, following the runbook.

## 9. Open questions

None. H-D1 to H-D6 are recorded in §3.A.

## 10. Implementation progress

Implemented 2026-10-08 → 2026-10-17 on `feature/hosting-h1-fleet-runtime` (PR to `inte/plugins`).

**Choices made at implementation** (none contradicts §3):
- **Step order.** The ten steps run as: directory, secrets, port, licence, database, **first admin**,
  process, route, health, backup. The first administrator is created before the process ever starts,
  so the seeded bootstrap account of a new database is never reachable from outside.
- **Version of a new customer**: the newest release installed on the host.
- **Rename (rule 5) and control-plane rule 22.** The old address answers 301 for 90 days and stays
  reserved for 12 months (rule 22 kept its 12-month reservation; its redirect is now 90 days).
- **A replica is keyed by the customer** (`c<id>`), never the slug: a rename keeps its history. The
  console's own database is replicated too (key `console`).
- **Health checks** read `/api/version` and require the expected `version`; a process that already
  exited fails at once instead of waiting 60 s.
- **Restore (rule 14)** restores into `guestflow.db.restoring`, checks it, and only then stops the
  instance; a backup that does not read is refused before anything stops. Replication is paused
  around the swap.
- **Platform mail (rules 18–20)**: the instance enforces the quota itself and keeps the day's count
  in `<data>/platform-mail.json`; the probe copies it into `mail_counters` and alerts at the limit.
  The `local` driver writes each message as JSON into `<instance>/outbox`.
- **Certificates (rule 15)** are read from what Caddy serves on 127.0.0.1:443 (SNI), not from its
  private data directory.
- **Root access**: the console runs as `guestflow`; sudo only allows `/usr/local/sbin/guestflow-systemctl`
  (the instance units) and `/usr/local/sbin/guestflow-litestream-apply` (rule 21).
- **Rule 11** is wired end to end (scope = instances whose `plugins` table has the plugin, same
  snapshot/health/rollback loop) behind a `pluginInstaller` adapter. Until the registry of phase 4
  provides it, the push answers 412 and « Versions » does not show it. *2026-10-18:* the adapter is
  `utils/pluginInstaller.js` on the console's own registry, wired by default (rule 11's note).
- **Local drivers**: detached child processes with a pid file and an `.enabled` marker (restarted
  when the console starts, as systemd does at boot), `proxy-routes.json` instead of Caddy, timestamped
  SQLite online-backup snapshots (every 10 min, 30 days) instead of Litestream. The copies outlive
  `removeReplica` until the purge, like a real replica.

**Review of 2026-10-17 (PR #691)** — fixed on the branch:
- Litestream no longer runs as root with a config the console could write (rule 21): it runs as
  `guestflow-app`, `/etc/litestream.yml` is root 644 and written by `guestflow-litestream-apply`
  from checked entries; the backup target lives in root-owned `/etc/guestflow/backup.env`.
- Instances, Litestream and the console have separate identities and views (rule 21, units in
  `deploy/hosting/`); Caddy's admin API moved to `/run/caddy/admin.sock` (0660, group `caddy`).
- The console lists and restores replicas **by URL** with `LITESTREAM_ACCESS_KEY_ID` /
  `LITESTREAM_SECRET_ACCESS_KEY` from its own environment (never in a file); a failed listing
  puts its reason into the backup alert. A deprovisioned customer's kept copies are therefore
  restorable and checked weekly without a false alert.
- The console's own database is no longer a Litestream entry (Litestream cannot read the console's
  directory): it is copied every night (7 kept) and sent with rclone.
- « Restaurer à une date » moves the current files aside by renaming them (a corrupt or missing
  database no longer blocks the restore), runs in the customer's sequence lock, and holds fleet
  updates back (409 `RESTORE_RUNNING`).
- A fleet update stops the instance before its snapshot, then starts it on the new version, so a
  rollback loses nothing; each instance is updated inside its customer's sequence lock.
- Port allocation retries on the UNIQUE conflict of two simultaneous creations.
- An alert email counts as sent once one operator received it.
- The probe asks each replica every 5 minutes, measures disk asynchronously and probes 8 customers
  at a time.
- The platform's daily quota is reserved before the send (a failed send gives its slot back), so
  simultaneous sends never pass it.
- Rules 21–23 appended (§3.G).

**Second review of 2026-10-17 (commit after 2cf8fa46)** — fixed on the branch:
- Litestream 0.3 ignores an endpoint or region given in a replica URL's query: the console's listings
  and restores now use a one-database configuration file (endpoint, region, `force-path-style`)
  written to its own `data/tmp/` and removed after the call; the keys stay in the environment.
- Releases: `releases/` is `guestflow:guestflow-app` 2750 and every file is made group-readable,
  never group-writable, after extraction and `npm ci` (`shareRelease`).
- Databases created or replaced by the console (init, first admin, rollback, restore) are set 0660;
  SQLite gives their `-wal`/`-shm` the database's mode.
- One user per instance, keyed on the customer (a rename keeps it), Litestream as its own user,
  `ProtectProc=invisible` + `ProcSubset=pid` (`PrivatePIDs=` needs systemd 257; Debian 12 has 252).
- Every console read, copy or export of an instance's file refuses links and paths leading out of the
  instance's directory; the licence's temporary file is created with `O_EXCL`.
- Env files moved to `/srv/guestflow/envs/<slug>` (an older one is moved once by the provisioner).
- A restore counts as running from its first instant; its swap never starts an instance without a
  database and moves Litestream's state of the old file aside.
- The Litestream wrapper refuses a database listed twice and takes the backup target from the
  console (one source of truth; `/etc/guestflow/backup.env` is gone); bootstrap restarts Litestream.
- Instances and the console share the host's loopback: Caddy adds a secret header
  (`GUESTFLOW_PROXY_SECRET`, `CP_PROXY_SECRET`) and both drop `X-Forwarded-*` without it.
- The real-host check, `deploy/hosting/test/` (privileged Docker, Debian 12 + systemd + SeaweedFS
  S3), runs `bootstrap-host.sh` and every scenario through the console; not in CI. Run on
  2026-10-17: 37/37 checks (two customers, fleet update and forced rollback, replica listed and
  restored at a date, weekly check, deprovision/reactivate/rename/erase, isolation from inside an
  instance). It found and fixed: copied files keeping their source's group (release unreadable by
  the instances), `RestrictSUIDSGID=` refusing directories in the setgid instance directories,
  simultaneous creations dropping each other from Litestream's configuration and racing on Caddy's
  reload, and two bootstrap errors (pipefail on a fresh host, the firewall's OpenSSH profile).
- On a real host a release that dies at start is retried by systemd (`Restart=on-failure`), so the
  rollback comes after the full 60 s health window, not at once as with the local driver.

**Tests.**
- Control plane: `hosting-drivers` (15), `hosting-provisioner` (13), `hosting-releases` (3),
  `hosting-fleet-update` (6), `hosting-probe` (10), `hosting-restore` (7), `hosting-instance-files`
  (5) unit suites, and
  `hosting-lifecycle.integration.test.js` (real instances, local drivers, ~8 s) in the
  `console-server` CI job. C-phase suites updated where a manual step became automatic.
- Instance: `hosting-managed-instance.unit.test.js` (12).

**After merging #693 (2026-10-17):** the email-texts page's « M'envoyer un test » goes through the
account mailer, whose `available()` is `smtpConfigured()` — true on a managed instance without its own
SMTP — and which sends through `createEmailService`: the test leaves by the platform, From the
company's name at the platform address, Reply-To the company, counted in the day's quota. Previews
need no SMTP. Covered by a rule 19 test.
- Console client: `CustomerPage.hosting`, `FleetPage.hosting`, `VersionsPage.updates`. Instance client:
  `SettingsSystemUpdateSection.managed`, `SettingsSmtpSection.platform`.

**Console review of 2026-10-18** (branch `fix/review-console`): rules 24–29 appended (§3.H) and
rule 11 wired. Tests: control plane `hosting-access-recovery` (5), `hosting-instance-identity` (3),
`hosting-bootstrap-keys` (4), `hosting-release-target` (1), `hosting-process-restart` (4),
`hosting-plugin-push` (5); instance `hosting-instance-seed` (5), `hosting-plugin-push` (3); console
client `CustomerPage.access` (5), `VersionsPage.default-target` (2), `VersionsPage.plugin-push` (2);
instance client `SystemSettingsPage.public-url` (2).

**Second review of PR #701 (2026-10-18):** rules 30–33 appended. Tests: control plane
`hosting-plugin-push` (6); instance `hosting-plugin-push` (5), `hosting-instance-seed` (6).

**Final code review (2026-10-18):** rule 34 appended (no plugin field without a proxy secret).
Tests: instance `hosting-plugin-push` (5, the version handler test now covers rule 34).

**Left to the owner**: §8, and the host runbook `deploy/hosting/README.md`. Not exercised against a
real host: systemd, Caddy, Litestream and rclone are covered by their generated files and command
lines only.

**Audit R11 (2026-11-01):** rules 43–44 appended. Tests: control plane `audit-r11-console-export-archive` (5).

**Audit R22 (2026-11-04):** rule 45 appended. Tests: control plane `audit-r22-console-rename` (9), console client `CustomerPage.rename-pending` (3). The fixture `makeInstance` now holds its database back until the fake « database » step, as on a host.

**Audit R23 (2026-11-05):** rules 46–51 appended. Tests: control plane `audit-r23-console-lifecycle` (15).

**Audit R24 (2026-11-05):** rules 52–55 appended (F2–F5), F6 recorded under rule 45 and F7 under rule 48, with control-plane-plans-and-access rule 51 (F1). Tests: control plane `audit-r24-console-lifecycle` (5), console client `CustomerPage.licence-download` (2).
