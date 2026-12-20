// specs/settings/settings-fewer-fields.md rule 22 — cleaning and linen of a property: the three stored answers stay readable (a non-NULL answer
// wins over the options), the boot migration only empties an answer that says what the options say, never writes an option, and names an answer
// that differs. « Before » is the code of origin/master, written out as the values it gave: answer wins, NULL reads the options.
const test = require('node:test');
const assert = require('node:assert/strict');

const { freshDb, seedClient, seedReservation } = require('./guestEmailSequenceFixtures');
const { loadReservationGraph } = require('../domains/reservations/utils/reservationEmailGraph');
const { buildContext } = require('../domains/emails/utils/emailContextBuilder');
const { build: buildSasOffers } = require('../domains/reservations/models/reservationsSasOffersModel');
const migration = require('../migrations/settingsFewerFieldsMigration');

const ROLES = [['cleaning', 'cleaningIncluded'], ['bathroom_linen', 'towelsProvided'], ['bed_linen', 'bedLinenProvided']];

// [name, flag, option kept on the property, expected « included » of (cleaning, towels, beds), flag after the migration]
const CASES = [
  ['flag NULL, option offered', null, 'offered', true, null],
  ['flag NULL, option applicable but not offered', null, 'applicable', false, null],
  ['flag 1, option offered', 1, 'offered', true, null],
  ['flag 1, option applicable but not offered', 1, 'applicable', true, 1],
  ['flag 1, no such option', 1, 'none', true, 1],
  ['flag 0, option offered', 0, 'offered', false, 0],
  ['flag 0, option not offered', 0, 'applicable', false, null],
];

function setup() {
  const db = freshDb();
  db.prepare('INSERT INTO app_settings (id) VALUES (1)').run();
  db.prepare('DELETE FROM options').run();
  seedClient(db, { id: 1 });
  const optionIds = Object.fromEntries(ROLES.map(([type]) => [type, Number(db.prepare('INSERT INTO options (title, price, priceType, autoOptionType) VALUES (?, 20, ?, ?)').run(`Option ${type}`, 'per_stay', type).lastInsertRowid)]));
  CASES.forEach(([name, flag, option], i) => {
    const id = i + 1;
    db.prepare("INSERT INTO properties (id, name, nameArticle, doubleBeds, cleaningIncluded, towelsProvided, bedLinenProvided) VALUES (?, ?, 'au', 1, ?, ?, ?)").run(id, name, flag, flag, flag);
    if (option === 'none') return;
    for (const optionId of Object.values(optionIds)) {
      db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?)').run(id, optionId);
      if (option === 'offered') db.prepare('INSERT INTO property_option_defaults (propertyId, optionId, offered) VALUES (?, ?, 1)').run(id, optionId);
    }
  });
  return db;
}

function said(db, propertyId) {
  const reservationId = seedReservation(db, { propertyId, doubleBeds: 1 });
  const { vars } = buildContext({ ...loadReservationGraph(db, reservationId), settings: {}, lang: 'fr', sequence: { lastMinute: false } });
  return {
    cleaning: !/n'est pas compris/.test(vars.cleaningParagraph) && /compris/.test(vars.cleaningParagraph),
    towels: !/serviettes de toilette/.test(vars.bagList),
    beds: !/n'est pas compris/.test(vars.bedsParagraph),
    cleaningSold: buildSasOffers({ database: db }).isCleaningSoldForReservation(reservationId),
  };
}
const flagsOf = (db, id) => db.prepare('SELECT cleaningIncluded AS c, towelsProvided AS t, bedLinenProvided AS b FROM properties WHERE id = ?').get(id);
const defaultsDump = (db) => JSON.stringify(db.prepare('SELECT * FROM property_option_defaults ORDER BY propertyId, optionId').all());

test('rule 22 — the e-mails and the departure SAS say, before and after the migration, what origin/master said', () => {
  const db = setup();
  const originalLog = console.error;
  console.error = () => {};
  try {
    CASES.forEach(([name, , option, included], i) => {
      const id = i + 1;
      // The values of origin/master: the stored answer wins, NULL reads the options; the SAS reads the options alone.
      const expected = { cleaning: included, towels: included, beds: included, cleaningSold: option === 'offered' };
      assert.deepEqual(said(db, id), expected, `${name}, before`);
    });
    migration.settleIncludedFlags(db);
    CASES.forEach(([name, , option, included], i) => {
      const expected = { cleaning: included, towels: included, beds: included, cleaningSold: option === 'offered' };
      assert.deepEqual(said(db, i + 1), expected, `${name}, after`);
    });
  } finally { console.error = originalLog; }
});

test('rule 22 — the migration never writes an option, empties only an answer equal to the options, and a second run changes nothing', () => {
  const db = setup();
  const defaults = defaultsDump(db);
  const log = [];
  const originalLog = console.error;
  console.error = (m) => log.push(m);
  try {
    migration.settleIncludedFlags(db);
    assert.equal(defaultsDump(db), defaults);
    CASES.forEach(([name, , , , after], i) => assert.deepEqual({ ...flagsOf(db, i + 1) }, { c: after, t: after, b: after }, name));
    const rows = JSON.stringify(db.prepare('SELECT * FROM properties ORDER BY id').all());
    log.length = 0;
    migration.settleIncludedFlags(db);
    assert.equal(JSON.stringify(db.prepare('SELECT * FROM properties ORDER BY id').all()), rows);
    assert.equal(defaultsDump(db), defaults);
  } finally { console.error = originalLog; }
  // Each answer that differs is named with the property, the flag, what it says and what the options say; the three columns stay.
  assert.equal(log.length, 9);
  assert.ok(log.includes('[migration:settings-fewer-fields] flag 1, option applicable but not offered: cleaningIncluded says included, the options say not included; the stored answer stays in force.'));
  assert.ok(log.includes('[migration:settings-fewer-fields] flag 0, option offered: bedLinenProvided says not included, the options say included; the stored answer stays in force.'));
  assert.ok(!migration.DROPPED_COLUMNS.properties.some((c) => ROLES.some(([, flag]) => flag === c)));
});

test('rule 22 — a property that still carries the three pending facts keeps its sentences left out, as on origin/master', () => {
  const db = setup();
  db.prepare("UPDATE properties SET pendingFacts = 'caution,cleaning,towels,linen' WHERE id = 2").run();
  migration.settleIncludedFlags(db);
  assert.equal(db.prepare('SELECT pendingFacts FROM properties WHERE id = 2').get().pendingFacts, 'caution,cleaning,towels,linen');
  const reservationId = seedReservation(db, { propertyId: 2, doubleBeds: 1 });
  const { vars } = buildContext({ ...loadReservationGraph(db, reservationId), settings: {}, lang: 'fr', sequence: { lastMinute: false } });
  assert.equal(vars.cleaningParagraph, '');
  assert.doesNotMatch(vars.bedsParagraph, /linge de lit/i);
  assert.doesNotMatch(vars.bagList, /serviettes/i);
});
