// specs/guest-app/guest-app-link-email.md §4.2 (loop December 2 round 4, guest-app-stay-e2) — the stay-link read carries the « Partager » text,
// built server-side from the establishment name: the generic plugin's client prints it and names no establishment itself.
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  addStay, enable, freshDb, startApi,
} = require('./guestAppFixtures');
const { shareTextOf } = require('../appLinkSend');

const HOST = 'sejour.example.test';

test('§4.2: the stay-link read returns the share text with the configured establishment name', async () => {
  const db = freshDb();
  const ctx = await startApi(db, { guestHost: HOST, appName: 'Gîte des Tilleuls' });
  try {
    enable(ctx.api, db);
    const id = addStay(db);
    const read = await ctx.call('GET', `/api/guest-app/reservations/${id}/stay-link`);
    assert.equal(read.status, 200);
    assert.equal(read.body.shareText, 'Notre séjour au Gîte des Tilleuls : petit déjeuner, bain, portail…');
  } finally {
    await ctx.close();
  }
});

test('§4.2: the bath share text names the establishment too; a blank name falls back to the settings default', () => {
  assert.equal(shareTextOf('bath', () => 'Gîte des Tilleuls'), 'Ma séance de bain nordique au Gîte des Tilleuls.');
  assert.equal(shareTextOf('bath', () => '  '), 'Ma séance de bain nordique au Domaine Solio.');
});
