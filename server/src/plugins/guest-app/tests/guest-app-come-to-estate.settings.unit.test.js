// specs/guest-app/guest-app-come-to-estate.md rule 8 — the three destination settings of the Studio: empty by default, each judged on its own, the error
// naming the field, one save for the three.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApi, freshDb } = require('./guestAppFixtures');
const { memorySettings } = require('..');

const URL = '/api/guest-app/studio/settings';

async function open() {
  const store = memorySettings();
  const ctx = await startApi(freshDb(), { settingsStore: () => store });
  return { ...ctx, store };
}

test('rule 8: the three settings are empty until the Studio fills them in', async () => {
  const ctx = await open();
  try {
    const read = await ctx.call('GET', URL);
    assert.equal(read.status, 200, JSON.stringify(read.body));
    assert.deepEqual([read.body.arrivalName, read.body.arrivalPosition, read.body.arrivalGooglePlaceId], ['', '', '']);
  } finally { await ctx.close(); }
});

test('rule 8: one save writes the three and reads them back', async () => {
  const ctx = await open();
  try {
    const saved = await ctx.call('PUT', URL, { arrivalName: ' Domaine Solio, Satillieu ', arrivalPosition: '45.1615892, 4.6299588', arrivalGooglePlaceId: 'ChIJQ54WMBRt9UcR9apn9d21DnM' });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.deepEqual([saved.body.arrivalName, saved.body.arrivalPosition, saved.body.arrivalGooglePlaceId], ['Domaine Solio, Satillieu', '45.1615892, 4.6299588', 'ChIJQ54WMBRt9UcR9apn9d21DnM']);
    const cleared = await ctx.call('PUT', URL, { arrivalName: '', arrivalPosition: '', arrivalGooglePlaceId: '' });
    assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
    assert.equal(cleared.body.arrivalName, '');
  } finally { await ctx.close(); }
});

test('rule 8: an invalid position or place id is refused, names its field and writes nothing', async () => {
  const ctx = await open();
  try {
    const position = await ctx.call('PUT', URL, { arrivalName: 'Domaine', arrivalPosition: 'quelque part' });
    assert.equal(position.status, 400);
    assert.equal(position.body.field, 'arrivalPosition');
    assert.match(position.body.error, /Position invalide/);
    const placeId = await ctx.call('PUT', URL, { arrivalGooglePlaceId: 'trop court' });
    assert.equal(placeId.status, 400);
    assert.equal(placeId.body.field, 'arrivalGooglePlaceId');
    const longName = await ctx.call('PUT', URL, { arrivalName: 'x'.repeat(121) });
    assert.equal(longName.status, 400);
    assert.equal(longName.body.field, 'arrivalName');
    assert.equal(ctx.store.get('arrivalName'), null, 'nothing written');
  } finally { await ctx.close(); }
});

test('rule 8: a Google Maps link is accepted as the position', async () => {
  const ctx = await open();
  try {
    const saved = await ctx.call('PUT', URL, { arrivalPosition: 'https://www.google.com/maps/place/X/@45.1615892,4.6299588,17z' });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
  } finally { await ctx.close(); }
});
