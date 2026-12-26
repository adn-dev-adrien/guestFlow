// specs/options/baby-bed-supplement.md rules 20-21 (amended 2026-12-26, genericity-7) — « Lit bébé gratuit » is a platform setting:
// served by the « Plateformes » page (`null` on an own channel), saved there, read back by `isBabyBedFreeChannel` after every save,
// and a platform added as Booking starts ticked.
const path = require('path');
const os = require('os');
const fs = require('fs');

process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gf-baby-bed-free-')), 'c.db');

const test = require('node:test');
const assert = require('node:assert/strict');

const silent = console.log;
console.log = () => {};
const db = require('../database');
const platformsController = require('../domains/calendar/controllers/platformsController');
const { create: createPlatformsModel } = require('../domains/calendar/models/platformsModel');
const { isBabyBedFreeChannel, refreshBabyBedFreeChannels, refreshDirectChannels } = require('../domains/catalogue/utils/platformNameFormat');
console.log = silent;

createPlatformsModel(db).upsertByName('Booking.com');
for (const name of ['Airbnb', 'Lodgify']) db.prepare('INSERT OR IGNORE INTO platforms (name) VALUES (?)').run(name);
const idOf = (name) => db.prepare('SELECT id FROM platforms WHERE name = ?').get(name).id;

function call(handler, body) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  handler({ body, params: {}, query: {} }, res);
  return res;
}
const rowOf = (res, name) => res.body.platforms.find((p) => p.name === name);

test('a platform added as Booking.com starts ticked, the others not; direct shows no switch', () => {
  refreshBabyBedFreeChannels(db);
  const res = call(platformsController.listSettings);
  assert.equal(rowOf(res, 'BookingCom').babyBedFree, true);
  assert.equal(rowOf(res, 'Airbnb').babyBedFree, false);
  assert.equal(rowOf(res, 'direct').babyBedFree, null);
  assert.equal(isBabyBedFreeChannel('Booking'), true, 'the spellings of the channel are one');
  assert.equal(isBabyBedFreeChannel('Airbnb'), false);
});

test('a save ticks and unticks a platform, the cache follows without a restart', () => {
  const res = call(platformsController.saveSettings, { platforms: [{ id: idOf('Airbnb'), babyBedFree: true }, { id: idOf('BookingCom'), babyBedFree: false }] });
  assert.equal(res.statusCode, 200);
  assert.equal(rowOf(res, 'Airbnb').babyBedFree, true);
  assert.equal(isBabyBedFreeChannel('Airbnb'), true);
  assert.equal(isBabyBedFreeChannel('Booking'), false);
});

test('a save on direct, or on an own channel, is ignored', () => {
  call(platformsController.saveSettings, { platforms: [{ id: idOf('direct'), babyBedFree: true }] });
  assert.equal(db.prepare("SELECT babyBedFree FROM platforms WHERE name = 'direct'").get().babyBedFree, 0);
  db.prepare("UPDATE platforms SET countsAsDirect = 1 WHERE name = 'Lodgify'").run();
  refreshDirectChannels(db);
  call(platformsController.saveSettings, { platforms: [{ id: idOf('Lodgify'), babyBedFree: true }] });
  assert.equal(db.prepare("SELECT babyBedFree FROM platforms WHERE name = 'Lodgify'").get().babyBedFree, 0);
  assert.equal(rowOf(call(platformsController.listSettings), 'Lodgify').babyBedFree, null);
});
