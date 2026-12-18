const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb, insertRow, property, reservation } = require('./testDb');

const platformsModel = require('../domains/calendar/models/platformsModel');

// accounting-platform-commission-and-no-deposit.md §3.1 + §7.1.
// Plain :memory: fixture for the per-platform commission config.


function freshModel({ seedIcal = [] } = {}) {
  const db = testDb();
  const propertyId = seedIcal.length ? property(db) : null;
  for (const [i, label] of seedIcal.entries()) {
    insertRow(db, 'ical_sources', { propertyId, name: `${label} ${i}`, url: `https://ical.test/${i}`, platformKey: `${label}-${i}`, platformLabel: label });
  }
  // Mirror what database.js does at boot: 'direct' row + seed from iCal labels.
  db.prepare("INSERT OR IGNORE INTO platforms (name) VALUES ('direct')").run();
  db.exec("INSERT OR IGNORE INTO platforms (name) SELECT DISTINCT platformLabel FROM ical_sources WHERE platformLabel != ''");
  return { model: platformsModel.create(db), db };
}

// Lodgify counted as a direct sale, as productisation_v1 sets it on Solio (specs/plugins/plugins-phase-p-productisation.md rule 19).
require('../domains/catalogue/utils/platformNameFormat').setDirectChannels(['lodgify']);

test('platforms table is created with Direct row + auto-seeded from iCal sources', () => {
  const { model } = freshModel({ seedIcal: ['Airbnb', 'Gîtes de France', 'Airbnb'] });
  const rows = model.listAll();
  const names = rows.map((r) => r.name);
  // Direct is forced to the top via the ORDER BY.
  assert.equal(names[0], 'direct');
  // Then the deduped iCal labels (sorted ASC, case-insensitive).
  assert.deepEqual(names.slice(1).sort(), ['Airbnb', 'Gîtes de France']);
});

test('findByName matches case-sensitive on the stored name; upsertByName is idempotent', () => {
  const { model } = freshModel({ seedIcal: ['Airbnb'] });
  assert.ok(model.findByName('Airbnb'));
  assert.equal(model.findByName('nonsense'), null);
  // Idempotent: upsert of an existing name doesn't duplicate.
  const before = model.listAll().length;
  model.upsertByName('Airbnb');
  assert.equal(model.listAll().length, before);
  // Fresh name lands a new row.
  const created = model.upsertByName('Booking');
  assert.ok(created);
  assert.equal(model.listAll().length, before + 1);
});

test('update writes the per-platform config + leaves Direct untouched', () => {
  const { model } = freshModel({ seedIcal: ['Airbnb', 'Gîtes de France'] });
  const gdf = model.findByName('Gîtes de France');
  const updated = model.update({
    id: gdf.id,
    commissionAccountNumber: '62260500',
    hasVatOnCommission: 1,
  });
  assert.equal(updated.commissionAccountNumber, '62260500');
  assert.equal(updated.hasVatOnCommission, 1);

  // Direct row: write is silently dropped — returns the unchanged row.
  const direct = model.findByName('direct');
  const direct2 = model.update({
    id: direct.id,
    commissionAccountNumber: '99999999',
    hasVatOnCommission: 1,
  });
  assert.equal(direct2.commissionAccountNumber, null);
  assert.equal(direct2.hasVatOnCommission, 0);
});

test('upsertByName ignores empty / whitespace-only names', () => {
  const { model } = freshModel();
  const before = model.listAll().length;
  assert.equal(model.upsertByName(''), null);
  assert.equal(model.upsertByName('   '), null);
  assert.equal(model.upsertByName(null), null);
  assert.equal(model.listAll().length, before);
});

test('listAll order: Direct first, then platforms sorted case-insensitively', () => {
  const { model } = freshModel({ seedIcal: ['Zoo', 'aardvark', 'Beta'] });
  const names = model.listAll().map((r) => r.name);
  assert.equal(names[0], 'direct');
  assert.deepEqual(names.slice(1), ['aardvark', 'Beta', 'Zoo']);
});

test('rescan unions ical_sources + reservations.platform (idempotent, returns inserted count)', () => {
  const db = testDb();
  const propertyId = property(db);
  for (const label of ['Airbnb', 'Booking']) {
    insertRow(db, 'ical_sources', { propertyId, name: label, url: `https://ical.test/${label}`, platformKey: label, platformLabel: label });
  }
  reservation(db, { platform: 'Airbnb' });     // duplicate of iCal label
  reservation(db, { platform: 'Greengo' });    // new platform via manual reservation
  reservation(db, { platform: 'direct' });     // excluded (case-insensitive)
  reservation(db, { platform: 'Direct' });     // excluded
  reservation(db, { platform: '' });           // excluded (empty)
  insertRow(db, 'platforms', { name: 'direct' });
  const model = platformsModel.create(db);

  const inserted = model.rescan();
  // 3 new rows: Airbnb, Booking (iCal), Greengo (reservation). 'direct' and empty skipped.
  assert.equal(inserted, 3);
  const names = model.listAll().map((p) => p.name).sort();
  assert.deepEqual(names, ['Airbnb', 'Booking', 'Greengo', 'direct']);

  // Re-run: idempotent, returns 0.
  assert.equal(model.rescan(), 0);
});

// ── Payout delay (specs/platforms/platform-payout-due-date.md §3.1 rules 6-7) ───────────────────────────

// specs/platforms/platform-payout-due-date.md rule 6
test('payout delay: set and read back, per platform', () => {
  const { model } = freshModel({ seedIcal: ['Airbnb', 'Booking'] });
  assert.equal(model.getPayoutDueDays('Airbnb'), 10, 'the column default is the intended value');
  assert.deepEqual(model.setPayoutDueDays('Airbnb', 3), { id: 2, name: 'Airbnb', payoutDueDays: 3 });
  assert.equal(model.getPayoutDueDays('Airbnb'), 3);
  assert.equal(model.getPayoutDueDays('Booking'), 10, 'the other platform is untouched');
  assert.equal(model.setPayoutDueDays('Airbnb', 0).payoutDueDays, 0, '0 is a legitimate setting');
});

// specs/platforms/platform-payout-due-date.md rule 7bis
test('payout delay: matched by SLUG, so an iCal platformKey finds its catalogue row', () => {
  const { model } = freshModel({ seedIcal: ['GitesDeFrance'] });
  model.setPayoutDueDays('GitesDeFrance', 21);
  // What a reservation imported from iCal actually stores in `reservations.platform`.
  assert.equal(model.getPayoutDueDays('gites-de-france'), 21);
  assert.equal(model.getPayoutDueDays('GITESDEFRANCE'), 21);
});

// specs/platforms/platform-payout-due-date.md rule 7
test('payout delay: own channels and unknown platforms fall back to the default', () => {
  const { model } = freshModel({ seedIcal: ['Airbnb'] });
  assert.equal(model.getPayoutDueDays('direct'), 10);
  assert.equal(model.getPayoutDueDays('Lodgify'), 10, 'the guest pays us — no payout to wait for');
  assert.equal(model.getPayoutDueDays('NeverHeardOf'), 10);
  assert.equal(model.getPayoutDueDays(''), 10);
  assert.equal(model.getPayoutDueDays(null), 10);
  // …and an own channel can never be configured.
  assert.equal(model.setPayoutDueDays('direct', 5), null);
  assert.equal(model.setPayoutDueDays('Lodgify', 5), null);
});

// specs/platforms/platform-payout-due-date.md rule 36
test('payout delay: a never-synced platform is upserted on first configuration', () => {
  const { model, db } = freshModel();
  const out = model.setPayoutDueDays('Abritel', 14);
  assert.equal(out.name, 'Abritel');
  assert.equal(db.prepare("SELECT payoutDueDays FROM platforms WHERE name = 'Abritel'").get().payoutDueDays, 14);
});
