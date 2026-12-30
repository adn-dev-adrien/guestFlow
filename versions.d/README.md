# Version fragments

A pull request never sets a version. When it changes a plugin or the SDK, it adds a **fragment**
here saying *what* changed; the release (`/guestflow-release`, `scripts/apply-version-fragments.mjs`) decides *which version*
each of them carries, once per release, so two branches never collide
(`specs/plugins/release-versions-from-fragments.md`). The core works the same way through `changelog.d/`.

## Add a fragment

```
versions.d/<component>--<category>--<branch-unique-slug>.md
```

- `<component>`: a plugin id (`linen`) or `sdk`. **`wordpress` (the site's connector) is refused here**: it has its own
  repository, `guestflow-wordpress` (`connectors.wordpress` of `scripts/plugins.lock.json`), whose `versions.d/` takes
  `wordpress--<category>--<slug>.md`; `publish-plugin.mjs prepare wordpress --repo <clone>` applies them there.
- `<category>`: `added` | `changed` | `fixed` | `removed`.
- `<branch-unique-slug>`: kebab-case, unique to the branch.
- Content: `- ` bullets only, no heading.
  - **plugin**: French lines the operator reads in the update dialog, short and impersonal. The release writes them under the
    plugin's new version in `manifest.json` and adds « Demande le SDK x.y.z de GuestFlow. ».
  - **sdk**: one English bullet naming the entry points added, changed or removed (it goes into the release report).

```markdown
- Le stock de serviettes est lu sur la bonne semaine.
```

Required (`node scripts/check-plugin-versions.mjs --base origin/master`, in `prepush`, `verify` and `ci lite`):

- a plugin changed (its server or client folder, tests excepted, or a core client file its web apps build in) → `<plugin-id>--…`;
- the SDK changed (`server/src/plugins/sdk/**`, the client SDK, `hostModules.json`, `coreModules.json`) → `sdk--…`.

Never touch a version field in a pull request: a manifest's `version`, `sdk` or `changelog`, `SDK_VERSION`. A core module or name added to
`server/src/plugins/sdk/coreModules.json` is recorded in `coreModuleHistory.json` under the version `"next"`.
Core modules removed: add an `sdk--removed--<slug>.md` fragment (the release then asks for the SDK major).

**A plugin that has its own repository** (`scripts/plugins.lock.json`) takes its fragments in the `versions.d/` of that repository,
same names and content; one here is refused. `publish-plugin.mjs prepare <plugin-id> --repo <clone>` applies them there.

**One exception**: publishing a plugin without a GuestFlow release (`specs/plugins/plugin-repositories.md` rule 7b).
`node scripts/publish-plugin.mjs prepare <plugin-id>` applies that plugin's fragments to its manifest and deletes them;
commit exactly that, in its own pull request, then `publish` once it is on `master`.

## Level per category (the release deduces it; the strongest of a component's fragments wins)

| Category | plugin (and the connector, in its repository) | SDK |
|---|---|---|
| `added` | minor | minor |
| `changed` | minor | **major** (stops the release: the user decides) |
| `fixed` | patch | patch |
| `removed` | minor | **major** (stops the release: the user decides) |

New version = the previous tag's version + the
level; a manifest already above that (bumped by a pull request merged before the fragments) keeps its higher version.

## At release time

```
node scripts/apply-version-fragments.mjs --plan     # the plan of the whole release, writes nothing
node scripts/apply-version-fragments.mjs --apply    # writes the versions, deletes the fragments (after the core bump)
```
