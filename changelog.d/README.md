# Changelog fragments

To avoid `CHANGELOG.md` merge conflicts between parallel branches, **unreleased changelog entries
are not written directly into `CHANGELOG.md`**. Each change adds its own **fragment file** here, so
two PRs never touch the same lines.

## Add an entry (every PR that needs a changelog line)

Create one file per change:

```
changelog.d/<category>--<short-slug>.md
```

- `<category>` ∈ `added` | `changed` | `fixed` | `removed` | `migration` (matches the Keep a
  Changelog sections, plus `migration` for data-affecting DB changes); `detail` is the one other prefix
  (see « A release too long to publish whole »).
- `<short-slug>` is a kebab-case hint, ideally unique to the branch (e.g. the feature name). Using a
  branch-unique slug guarantees no filename collision between PRs.

The **file content is the markdown bullet(s)** exactly as they should appear under that section — no
heading, just the `- …` lines. Example — `changelog.d/added--j7-email-baby-beds.md`:

```markdown
- **J-7 email — baby-bed notice** (spec `j7-email-baby-beds.md`, 2026-06-08). … +7 server tests.
```

That's it. Because each PR adds a **new file**, `git` never reports a conflict.

### A line about one plugin

A bullet that starts with `plugin:<id>` belongs to that plugin (specs/plugins/plugins-phase-4-registry.md
rule 24); in `CHANGELOG.md` it appears as « **Plugin `<id>`** — … ». The operator reads the
plugin's own lines elsewhere: in the update dialog of the Plugins page, from the plugin's
`manifest.json`. Those lines, **in French**, are not written in the manifest by the pull request: it adds a fragment
`versions.d/<plugin-id>--<category>--<slug>.md` (`versions.d/README.md`) and the release sets the version and writes the
manifest's `changelog` entry — CI refuses a changed plugin without that fragment, and a pull request that moves a version
(`node scripts/check-plugin-versions.mjs --base origin/<base>`; specs/plugins/release-versions-from-fragments.md).

```markdown
- plugin:linen The towel stock is read on the right week.
```

### A release too long to publish whole

GitHub refuses a release body above **125,000 characters**, and the body is the `CHANGELOG.md` section.
`node scripts/build-changelog.mjs --check-digest X.Y.Z` (run by the release workflow's `verify` job) fails
above that limit, and the preview and `--release` print a warning. When a release carries hundreds of
fragments, condense them instead of publishing them whole:

1. Fold the fragments as they are into `docs/changelog/X.Y.Z-detail.md` (the committed archive: the
   output of the preview, with a heading naming the release);
2. replace them with a few fragments per category, one bullet group per domain, each bullet stating the
   operator-visible change, every `migration` item kept explicit;
3. add `changelog.d/detail--<slug>.md`: a fragment whose text closes the section, after every category and
   under a `### Détail` heading of its own, as one bullet. It carries the line pointing to the archive. It is a
   heading and a bullet because 3.21.0's update dialog parser glues any other line onto the bullet above it.

4.0.0 is the example (`docs/changelog/4.0.0-detail.md`; specs/hosting/self-update-and-releases.md rule 56).

## Preview the pending changelog

```
node scripts/build-changelog.mjs
```

Prints the assembled `### Added / ### Changed / …` block from every fragment — a preview of what the
next release's `## [Unreleased]` will contain.

## At release time

```
node scripts/build-changelog.mjs --release X.Y.Z [YYYY-MM-DD]
```

Folds every fragment (grouped by category) **and** any bullets already sitting under
`## [Unreleased]` in `CHANGELOG.md` into a new dated `## [X.Y.Z]` section, resets `## [Unreleased]`
to empty, and deletes the consumed fragment files. Review the diff, then commit.

It also scaffolds the section's **operator digest** — a `### Summary` block holding a TODO line:

```
node scripts/build-changelog.mjs --check-digest X.Y.Z
```

That digest is the *only* thing the update dialog shows an operator before they click « Installer »;
every other section is folded behind « Tout le changelog » (`specs/hosting/self-update-and-releases.md`
rule 20c). It is at most 6 lines of at most 160 characters, written **in French** — the one block in
this repository deliberately not in English, because it exists to be read inside the application.

There is deliberately **no `summary--` fragment category**. A digest written per change would be a
second changelog; this one is written once, at release time, from the whole set of changes. The
release workflow's `verify` job runs `--check-digest`, so a forgotten or over-long digest fails the
release rather than reaching an operator.

> Transition note (2026-06-08): the `## [Unreleased]` block in `CHANGELOG.md` still holds the
> pre-fragment entries (#144–#146). They are folded in automatically at the next release alongside
> the fragments — nothing to migrate by hand.
