- One plugin version can be published without a GuestFlow release (`scripts/publish-plugin.mjs`): a release asset
  `plugin-<id>-v<version>` of this repository, listed in a signed index on the `plugin-registry` branch.
- An instance follows the package address an index entry names (a GitHub release asset, one redirect).
- A GuestFlow release ships the published bytes of an already published plugin version.
