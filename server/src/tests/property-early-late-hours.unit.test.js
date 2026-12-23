// specs/guest-app/guest-app-early-late-booking.md rules 7-8 — a lodging stores its earliest arrival and its latest departure (13:00 when none is sent); a malformed hour is refused.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../database');
const model = require('../domains/catalogue/models/propertiesModel');
const { validatePropertyInput } = require('../domains/catalogue/utils/propertyValidation');

const hoursOf = (id) => ({ ...db.prepare('SELECT earliestCheckIn, latestCheckOut FROM properties WHERE id = ?').get(id) });

test('a lodging created without the two hours holds 13:00 and 13:00; the ones sent are stored', async () => {
  const plain = (await model.create({ name: 'Sans heures', maxGuests: 4 })).id;
  assert.deepEqual(hoursOf(plain), { earliestCheckIn: '13:00', latestCheckOut: '13:00' });
  const set = (await model.create({ name: 'Avec heures', maxGuests: 4, earliestCheckIn: '10:00', latestCheckOut: '15:00' })).id;
  assert.deepEqual(hoursOf(set), { earliestCheckIn: '10:00', latestCheckOut: '15:00' });
});

test('an update changes them, and a save that sends none keeps the stored ones', async () => {
  const id = (await model.create({ name: 'À changer', maxGuests: 4 })).id;
  await model.update(id, { name: 'À changer', maxGuests: 4, earliestCheckIn: '11:00', latestCheckOut: '14:00' });
  assert.deepEqual(hoursOf(id), { earliestCheckIn: '11:00', latestCheckOut: '14:00' });
  await model.update(id, { name: 'À changer', maxGuests: 4 });
  assert.deepEqual(hoursOf(id), { earliestCheckIn: '11:00', latestCheckOut: '14:00' });
});

test('a malformed hour is refused at the boundary', () => {
  const errors = validatePropertyInput({ name: 'X', maxGuests: 4, earliestCheckIn: '25:99', latestCheckOut: 'tard' });
  assert.equal(errors.earliestCheckIn, 'Heure invalide.');
  assert.equal(errors.latestCheckOut, 'Heure invalide.');
});
