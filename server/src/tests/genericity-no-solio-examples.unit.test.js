// specs/guest-app/guest-app.md (settings) + specs/gift-vouchers/gift-voucher-campaigns.md — a generic plugin shows no phone number and no example address of the first establishment (genericity-10, loop dec3).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const client = (file) => fs.readFileSync(path.join(__dirname, '..', '..', '..', 'client', 'src', file), 'utf8');

test('the gift-vouchers changelog holds no phone number', () => {
  assert.doesNotMatch(read('plugins/gift-vouchers/manifest.json'), /06 15 73 93 37/);
});

test('the example addresses of the guest-app settings and Studio are neutral', () => {
  const files = [read('plugins/guest-app/settings.js'), read('plugins/guest-app/studio/establishmentSubject.js'), client('plugins/guest-app/SettingsGuestAppSection.jsx')];
  files.forEach((text) => assert.doesNotMatch(text, /domainesolio\.com/));
  assert.match(read('plugins/guest-app/settings.js'), /sejour\.exemple\.fr/);
});
