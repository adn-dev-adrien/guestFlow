// specs/site/wordpress-plugin-self-update.md rule 11 — the connector installs an update only when the release's
// SHA256SUMS carries GuestFlow's Ed25519 signature. No PHP harness: the updater's source is read, and its embedded
// key is proven to verify a signature made the way scripts/sign-release.mjs makes one (signSums).

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { signSums } = require('../domains/settings/utils/releaseSignature');

const src = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'integrations', 'wordpress', 'guestflow-booking', 'includes', 'class-gf-updater.php'), 'utf8');
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

test('rule 11: the embedded key is a raw 32-byte Ed25519 public key', () => {
  const raw = Buffer.from(src.match(/RELEASE_PUBLIC_KEY = '([A-Za-z0-9+/=]+)'/)[1], 'base64');
  assert.equal(raw.length, 32);
  assert.equal(crypto.createPublicKey({ key: Buffer.concat([SPKI_PREFIX, raw]), format: 'der', type: 'spki' }).asymmetricKeyType, 'ed25519');
});

test('rule 11: a signature in the sign-release format verifies with the raw key over the exact bytes, and fails on any change', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(SPKI_PREFIX.length);
  const key = crypto.createPublicKey({ key: Buffer.concat([SPKI_PREFIX, raw]), format: 'der', type: 'spki' });
  const sums = 'a'.repeat(64) + '  guestflow-booking-1.39.0.zip\n';
  const sig = Buffer.from(signSums(sums, privateKey), 'base64');
  assert.equal(sig.length, 64, 'the length sums_signed requires');
  assert.equal(crypto.verify(null, Buffer.from(sums), key, sig), true);
  assert.equal(crypto.verify(null, Buffer.from(sums.replace('1.39.0', '1.39.1')), key, sig), false);
});

test('rule 11: SHA256SUMS.sig of the same release is read and an unsigned listing installs nothing', () => {
  assert.match(src, /strrpos\(\$package, '\/'\)\) \. '\/SHA256SUMS\.sig'/);
  assert.match(src, /if \(\$listing === '' \|\| !\$this->sums_signed\(\$listing, \$signature\)\) \{\n\s+return new WP_Error\('gf_package_signature'/);
  assert.ok(src.indexOf('sums_signed($listing') < src.indexOf('download_url($package'), 'checked before anything is downloaded');
  assert.match(src, /sodium_crypto_sign_verify_detached\(\$sig, \$listing, \$key\)/);
  assert.match(src, /strlen\(\$sig\) !== 64 \|\| \$key === false \|\| strlen\(\$key\) !== 32\) \{\n\s+return false;/);
});
