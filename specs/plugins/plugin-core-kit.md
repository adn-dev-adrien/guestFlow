# Core kit — a plugin tests itself without GuestFlow

| Field | Value |
|---|---|
| **Status** | Implemented (2026-12-30) |
| **Branch** | `fix/skills-plugin-repositories` |
| **Created** | 2026-12-30 |
| **Author** | Adrien |
| **Related PR** | #1501 |

---

## 1. Context

The 23 plugins and the WordPress connector live in their own repositories (`plugin-repositories.md`). Their 1 741 test files moved with
them, none is missing, but no repository runs anything on a pull request (rule 7 of that spec: no Actions, the monthly ceiling).

The owner's request (2026-12-30): a simulator of the core, so that a plugin is autonomous. The contract between a plugin and the core
is what must hold, so testing a plugin should not need GuestFlow. Simple, light, and still a protection against bugs. The same day: only
the owner's account may push or merge on a plugin's `main` and promote a version.

Measured that day:

- The contract is written: the SDK, and 150 core modules with the names a plugin may call (`server/src/plugins/sdk/coreModules.json`).
- Of 1 571 plugin test files, 654 stay inside the contract and 917 reach past it (fixtures, models, client services).
- The core without its tests nor its plugins is an archive of 4.8 MB. Each plugin alone in it: 9 333 tests, 10 failures, plus 6 client files that
  import another plugin. Every cause is a test reading a file of another plugin, of the connector or of the control plane.
- 12 plugins finish in under 20 s, `guest-app` in 3 min, on a busy Mac.

A simulator written by hand would be 150 modules to imitate and keep true. It would pass when the real core fails.

## 2. Goal

`npm test` in a plugin's repository, with no GuestFlow checkout, says whether the plugin works with the latest released GuestFlow.

## 3. Functional rules

### 3.A The kit

1. **The simulator is the real core, boxed.** `guestflow-core-kit.tgz` is generated from GuestFlow's sources: server, client, schema, SDK and test
   helpers. It holds no plugin, no core test, no screen asset. Nothing in it is written by hand, so it cannot drift from the core it was built from.
   It is made of the tracked files of `server/`, `client/` and `scripts/`, `.nvmrc`: a file not yet added to git is not in the kit.
2. **It is an npm package**: its dependencies are those of the server and the client, at the versions GuestFlow locks, and its command runs a
   plugin's tests. The kit is laid in a git-ignored folder of the plugin's clone (`.core/`), the plugin inside it, alone. A green run removes the
   folder; a red one leaves it to look into.
3. **Each GuestFlow release publishes its kit** among its assets, named in the release's signed `SHA256SUMS`.
4. **`npm test` uses the kit of the latest release**: `npx` is given the address of the latest release's asset and asks for it again at each run (npm 11), so the
   command needs the network. **`npm run plugin:test -- <clone>`**, run in a GuestFlow checkout,
   builds the kit from that checkout and tests the clone in it: for a change that needs a core not released yet, and until the first release that carries a kit.
   > **Sans test** — the download needs a published release; the checkout's command is proven by the real run over the 24 repositories (§7).
5. **A plugin's repository holds one file for this**, `package.json` with its `test` command. The web apps of `guest-app` run their own suites after it. The
   file does not enter the package an instance installs, and `fetch-plugins` does not lay it.

### 3.B What protects from bugs

6. **The contract is judged first**: every core module and name the plugin calls exists in the kit, its `sdk` range accepts it, and its shipped code loads
   nothing but its own files, the SDK and the packages the core ships. A break is named, not discovered through a failing test nor at the publication: the
   judges are those of the package build and of the SDK's census. A name reached in a form they do not read is left to the suites.
7. **A test that needs another plugin is skipped in the kit, with its name**, and runs in GuestFlow. The run prints how many, and their names: the server tests skipped with a `requires <ids>` reason (`requirePlugins`,
   `skipWithout`), and the client tests skipped in a file that calls `lacksPlugins`. A bare `{ skip: !flag }` counts as skipped, without a name.
8. **New tests stay inside the contract.** The number of test files that load a core file outside the SDK (import, `require`, `vi.mock`) is written in `package.json`; `npm test` fails when it rises, and asks to
   lower it when it falls.
9. **GuestFlow keeps the whole proof**: `npm run verify` still lays the 23 plugins and runs everything, tests across plugins included, before a lock
   moves; publishing still tests the plugin in the released GuestFlow and in `master` (`plugin-repositories.md` rule 6).
   **Sans test** — the absence of a change to `verify` and to the publication.
9bis. **The kit judges the plugin's specs too** (added 2027-01-02, `specs/plugins/plugin-specs-in-their-repositories.md`
   rule 12): `npm test` fails when a rule is added to a spec of the clone without a test citing it, against the clone's
   `origin/main`; without `specs/`, git or `origin/main` it says the gate was skipped.
   > **Sans test** — proven by `plugin-specs-in-their-repositories.md` rule 12.

### 3.C Where it runs

10. **On the Mac only, no GitHub Actions** (owner's choice, 2026-12-30): `npm test` before a plugin's pull request is merged, by whoever merges it.
    `plugin-repositories.md` rule 7 stands.
    **Sans test** — the absence of a workflow in the other repositories.

### 3.D Who may push, who signs

11. **Only the owner's account changes `main` or a `v*` tag** of a plugin's repository or of the connector's, and the `plugin-registry` branch. GitHub rulesets hold it, with
    the organization's owner as the only exception. The organization's installed apps, which may write to every repository, are refused.
    In place since 2026-12-30 on the 24 repositories and the registry branch; a new plugin repository gets the same two rulesets.
    **Sans test** — a setting of GitHub.
12. **Claude signs for the owner, from the owner's Mac, once the checks are green** (owner's choice, 2026-12-30): `plugin-repositories.md` rules 2 and 4 stand. An instance accepts
    a plugin only from the index signed by the registry key, or from a release signed by the release key.
    **Sans test** — the refusals are tested by `plugins-phase-4-registry.md`.

## 4. Architecture

### 4.1 Server side (`server/src/`)

| Layer | File | T/C | Responsibility in this change |
|---|---|---|---|
| — | — | — | No change in the application |

### 4.2 Client side (`client/src/`)

None.

### 4.3 Tooling

| File | T/C | Responsibility |
|---|---|---|
| `scripts/build-core-kit.mjs` | C | Builds the kit from the tree (rules 1, 2) |
| `scripts/core-kit/run.mjs` | C | The kit's command: lays the plugin, judges the contract, runs its suites, holds the count (rules 2, 5-8) |
| `scripts/lib/coreModuleReads.mjs` | C | The names a source reads from the core modules, moved out of the SDK's census so both judge with one reader (rule 6) |
| `scripts/build-plugin-packages.mjs` | — | Its two judges of what shipped code may load are reused by the kit (rule 6) |
| `scripts/plugin-removal.mjs` | T | Its « keep only these plugins » step is reused by the kit |
| `package.json` | T | `plugin:test`: `scripts/build-core-kit.mjs --test <clone>` (rule 4) |
| `server/src/tests/core-kit.unit.test.js` | C | The rules of this spec, on a fake tree |
| `.github/workflows/release.yml` | T | Adds the kit to the release's assets (rule 3) |
| Each plugin's repository | T | `package.json`; the tests that read a file of elsewhere skip without it (rule 7) |

## 5. Data model

None.

## 6. UI / UX

None.

## 7. Test plan

- `core-kit.unit.test.js` — the kit holds no plugin nor core test; a missing contract name is named, whatever the form that reads it; shipped code loading the core directly
  is refused; the count refuses a rise; a test that needs another plugin is skipped and counted; a test file that ends before its last test is a red run.
- Real run, 2026-12-30: the 24 repositories green, each alone in the kit (10 230 tests passed, 290 skipped, all for want of another plugin). Before their
  corrections 16 were; the other 8 were red only on tests reading a file of another plugin, of the connector or of the control plane.
- Only a release can show the download from the release's address: to check after the first one that carries the kit.

## 8. Out of scope

- Rewriting the 917 test files that reach past the contract. They run as they are; rule 8 only stops new ones.
- A browser test per plugin: the end-to-end suite stays in GuestFlow.
- Running the tests on GitHub, and a passphrase on the signing keys: proposed and declined by the owner on 2026-12-30.

## 9. Open questions

### Resolved

- 2026-12-30 — a box generated from the real core rather than a simulator written by hand; run on the Mac, not on GitHub; Claude keeps signing.
