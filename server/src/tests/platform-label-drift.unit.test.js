// specs/platforms/normalize-platform-names.md addendum 2026-10-27, item 22 — saving a calendar must not respell its
// platform. A sentence-case pass before `formatPlatformName` turned `GitesDeFrance` into `Gitesdefrance`
// and `AirbnbTente` into `Airbnbtente`: a second catalogue row with no commission, every import tagged
// with it, and the GdF intake reading 0 % instead of 10 %. The boot de-duplication now groups spellings
// by slug, so such a pair merges back into the operator's row.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');

const db = require('../database');
const platformsModel = require('../domains/calendar/models/platformsModel');
const icalModel = require('../domains/calendar/models/propertyIcalModel');

const propertyId = Number(db.prepare("INSERT INTO properties (name, maxGuests) VALUES ('Gîte', 8)").run().lastInsertRowid);

for (const [name, commission] of [['GitesDeFrance', 10], ['AirbnbTente', 15]]) {
  test(`saving the « ${name} » calendar keeps the catalogue's spelling and its commission`, () => {
    db.prepare('INSERT INTO platforms (name, commissionPercent) VALUES (?, ?)').run(name, commission);
    const row = platformsModel.listForProperty(propertyId).find((r) => r.platformLabel === name);
    const created = icalModel.createSource(propertyId, { platformKey: row.platformKey, platformLabel: row.platformLabel, url: 'https://example.invalid/f.ics' });
    assert.equal(created.data.platformLabel, name);
    icalModel.updateSource(propertyId, created.data.id, { url: 'https://example.invalid/g.ics' });
    assert.equal(db.prepare('SELECT platformLabel FROM ical_sources WHERE id = ?').get(created.data.id).platformLabel, name);
    const rows = db.prepare('SELECT name, commissionPercent FROM platforms WHERE lower(name) = lower(?)').all(name);
    assert.deepEqual(rows, [{ name, commissionPercent: commission }], 'no second catalogue row');
  });
}

test('a free-typed label is still put in canonical form', () => {
  const created = icalModel.createSource(propertyId, { platformLabel: 'gîtes de france', url: '' });
  assert.equal(created.data.platformLabel, 'GitesDeFrance');
});
