// specs/plugins/plugin-repositories.md rule 7b — a plugin's release (`plugin-<id>-v…`) is never taken for a GuestFlow one.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');
const { fetchReleaseFeed, RELEASES_PER_PAGE } = require('../domains/settings/utils/releaseClient');

const ROOT = path.resolve(__dirname, '..', '..', '..');

test('the updater skips plugin releases and reads a page large enough to hold them', async () => {
  const release = (tag) => ({ tag_name: tag, draft: false, prerelease: false, body: '', assets: [] });
  const payload = [...Array.from({ length: 40 }, (u, i) => release(`plugin-linen-v1.0.${i}`)), release('v4.0.0')];
  const feed = await fetchReleaseFeed({ fetchImpl: async () => ({ ok: true, json: async () => payload }) });
  assert.deepEqual(feed.releases.map((r) => r.version), ['4.0.0']);
  assert.equal(RELEASES_PER_PAGE, 100);
});

test('the release tooling compares with a GuestFlow release, not a plugin one', async () => {
  const { previousRelease } = await import(pathToFileURL(path.join(ROOT, 'scripts', 'previous-release.mjs')).href);
  const of = (tagName) => ({ tagName, isDraft: false, isPrerelease: false });
  assert.equal(previousRelease(null, [of('plugin-linen-v9.9.9'), of('v4.0.0')]), 'v4.0.0');
});
