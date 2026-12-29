// specs/site/wordpress-connector-repository.md rule 2 — GuestFlow hands out an asset of its own repository or of the
// connector's, and of no other.
const test = require('node:test');
const assert = require('node:assert/strict');
const { isAllowedDownloadUrl } = require('../domains/settings/utils/releaseClient');

const asset = (repo) => `https://github.com/${repo}/releases/download/v1.45.0/guestflow-booking-1.45.0.zip`;

test('rule 2: the two repositories are accepted, and GitHub\'s storage hosts its assets redirect to', () => {
  for (const url of [asset('adn-dev-adrien/guestFlow'), asset('adn-dev-adrien/guestflow-wordpress'),
    'https://api.github.com/repos/adn-dev-adrien/guestflow-wordpress/releases/assets/1',
    'https://objects.githubusercontent.com/x', 'https://release-assets.githubusercontent.com/x']) assert.equal(isAllowedDownloadUrl(url), true, url);
});

test('rule 2: any other repository, look-alikes included, is refused', () => {
  for (const url of [asset('someone/guestFlow'), asset('adn-dev-adrien/guestflow-wordpress-x'), asset('adn-dev-adrien-x/guestFlow'),
    asset('adn-dev-adrien/guestFlow/../../someone/repo'), 'https://github.com/x/adn-dev-adrien/guestFlow/a.zip',
    'https://api.github.com/repos/someone/guestFlow/releases', asset('adn-dev-adrien/guestFlow').replace('https', 'http'),
    asset('adn-dev-adrien/guestFlow').replace('github.com', 'github.com.evil.test')]) assert.equal(isAllowedDownloadUrl(url), false, url);
});
