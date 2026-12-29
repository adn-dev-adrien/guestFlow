# WordPress connector — its own repository, released on its own

| Field | Value |
|---|---|
| **Status** | Approved |
| **Branch** | `inte/plugin-repositories` |
| **Created** | 2026-12-29 |
| **Author** | Adrien |
| **Related PR** | |
| **Summary for review** | [`docs/specs/2026-12-29-plugin-updates-signalled.html`](../../docs/specs/2026-12-29-plugin-updates-signalled.html) |
| **Builds on** | [`plugin-repositories.md`](../plugins/plugin-repositories.md), [`wordpress-plugin-self-update.md`](wordpress-plugin-self-update.md) |

## 1. Context

The site's connector (`integrations/wordpress/guestflow-booking/`) is published only as an asset of a GuestFlow release. The owner
asked on 2026-12-29 that it leave this repository like the plugins and be released on its own. Its versions reach the site through
GuestFlow's public `plugin-update` answer; the installed connector accepts only an archive of a `guestFlow` release whose
`SHA256SUMS` carries the release signature.

## 2. Goal

A connector change reaches WordPress › Extensions without a GuestFlow release.

## 3. Functional rules

1. **Its own public repository**, `guestflow-wordpress`, GPLv2 or later like the connector itself: the plugin folder, its tests and
   the pages of `integrations/wordpress/INSTALL.md`. Its `scripts/plugins.lock.json` entry works like a plugin's (`plugin-repositories.md` rules 9, 10, 12b): the laying command
   puts it back in `integrations/wordpress/`, so its tests keep running against GuestFlow's public API.
2. **Published like a plugin**, by the same command: version deduced from its own `versions.d/`, checks against the released GuestFlow
   and against the working tree, then a release `v<version>` holding `guestflow-booking-<version>.zip`, `SHA256SUMS` and
   `SHA256SUMS.sig`. The signature is made with the **release key** the connector already trusts, so no key changes on the site.
3. **GuestFlow says which version is the newest.** The signed index lists it under `connectors.wordpress`, apart from the plugins; the
   public `plugin-update` answer names the newer of the index's and the last GuestFlow release's.
4. **One bridge version.** An installed connector accepts an archive of the `guestFlow` repository only. The next GuestFlow release
   therefore ships, one last time, a connector that also accepts the new repository. Once the site runs it, every later
   version comes from the connector's own repository, and the release workflow stops packaging it.
5. **Installing stays a click in WordPress**, like today.

**Edge cases:**
- Index unreachable → GuestFlow answers with the last version it read.
- A site still on a connector older than the bridge → it ignores the new address and offers nothing, as for any malformed answer.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility |
|---|---|---|---|
| plugin host | `server/src/plugins/registryClient.js` | T | Reads `connectors.wordpress` of the signed index |
| settings | `server/src/domains/settings/models/updateStateModel.js` | T | Keeps the index's connector beside the last release's; `latestPlugin` read back is the newest of the two |
| settings | `server/src/domains/settings/utils/releaseClient.js` | T | `isAllowedDownloadUrl` accepts an archive of the two repositories |
| plugin | `server/src/plugins/website-booking/controllers/pluginUpdateController.js` | T | Shows the connector's own notes when the published version carries them |

### 4.2 Client side (`client/src/`)

No screen here; the update line is `specs/plugins/plugin-updates-signalled.md` rules 13–14. The connector's browser tests (`client/src/__tests__/wordpress-*.test.js`) leave with it.

### 4.3 Connector and tooling

| File | T/C | Responsibility |
|---|---|---|
| `integrations/wordpress/guestflow-booking/includes/class-gf-updater.php` | T | Accepts an archive of the new repository, same key (rule 4) |
| `scripts/plugins.lock.json`, `scripts/fetch-plugins.mjs` | T | The connector's entry, laid in `integrations/wordpress/` |
| `scripts/publish-plugin.mjs` | T | Checks and publishes the connector |
| `scripts/apply-version-fragments.mjs`, `scripts/check-plugin-versions.mjs` | T | No more connector fragment here |
| `.github/workflows/release.yml`, `.github/workflows/ci-lite.yml` | T | Packages the bridge version from the lock; `php -l` on the laid files |

### 4.4 API contract

`GET /public/v1/plugin-update` keeps its shape; `download_url` may name the new repository.

## 5. Data model

None.

## 6. UI / UX

None beyond WordPress's own update screen, on desktop and mobile.

## 7. Test plan

- Unit: index entry read and refused when malformed; newest of the two sources; the updater accepts both repositories and no other.
- Manual, on a copy of the site: the bridge version, then an update taken from the new repository, signature checked.

## 8. Out of scope

- Updating WordPress from GuestFlow; the `solio-site` repository.

## 9. Open questions

None.
