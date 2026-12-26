// specs/options/baby-bed-supplement.md rule 20 — a Booking platform row created by the first stay is free for the cot at once,
// without a restart or a save of the « Plateformes » page.
const path = require('path');
const os = require('os');
const fs = require('fs');

process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gf-baby-bed-insert-')), 'c.db');

const test = require('node:test');
const assert = require('node:assert/strict');

const silent = console.log;
console.log = () => {};
const db = require('../database');
const { create: createPlatformsModel } = require('../domains/calendar/models/platformsModel');
const { isBabyBedFreeChannel, setBabyBedFreeChannels } = require('../domains/catalogue/utils/platformNameFormat');
console.log = silent;

test('inserting the Booking row refreshes the free-cot set; another platform leaves it alone', () => {
  setBabyBedFreeChannels([]);
  const model = createPlatformsModel(db);
  model.upsertByName('Airbnb');
  assert.equal(isBabyBedFreeChannel('Airbnb'), false);
  assert.equal(isBabyBedFreeChannel('Booking.com'), false);
  model.upsertByName('Booking.com');
  assert.equal(isBabyBedFreeChannel('Booking.com'), true);
  assert.equal(isBabyBedFreeChannel('Booking'), true);
  assert.equal(isBabyBedFreeChannel('Airbnb'), false);
});
