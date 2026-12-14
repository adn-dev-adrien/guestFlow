// specs/guest-app/guest-app-arrival-time.md rule 46
// specs/guest-app/guest-app-arrival-time.md rule 6 — « Arrivée au plus tard »: properties.latestCheckIn, 17:00 by default (guest-bath-session-move rule 15).

const test = require('node:test');
const assert = require('node:assert/strict');

const { validatePropertyInput } = require('../domains/catalogue/utils/propertyValidation');
const { freshDb, seedProperty } = require('./guestEmailSequenceFixtures');
const propertiesModelModule = require('../domains/catalogue/models/propertiesModel');

const latestOf = (db, id = 1) => db.prepare('SELECT latestCheckIn FROM properties WHERE id = ?').get(id).latestCheckIn;

test('a lodging starts with a latest arrival at 17:00', () => {
  const db = freshDb();
  seedProperty(db, { id: 1, name: 'Le Gîte' });
  assert.equal(latestOf(db), '17:00');
});

test('the migration adds the column to an older database and the reservation column too', () => {
  const db = freshDb();
  const props = db.prepare('PRAGMA table_info(properties)').all().map((c) => c.name);
  const resa = db.prepare('PRAGMA table_info(reservations)').all().map((c) => c.name);
  assert.ok(props.includes('latestCheckIn'));
  assert.ok(resa.includes('earlyArrivalDueTime'));
});

test('create and update store the latest arrival; an update that does not send it keeps it', async () => {
  const db = freshDb();
  const model = propertiesModelModule.buildModel(db);
  const { id } = await model.create({ name: 'Nouveau', latestCheckIn: '21:30' });
  assert.equal(latestOf(db, id), '21:30');
  await model.update(id, { name: 'Nouveau' });
  assert.equal(latestOf(db, id), '21:30');
  await model.update(id, { name: 'Nouveau', latestCheckIn: '19:00' });
  assert.equal(latestOf(db, id), '19:00');
  const other = await model.create({ name: 'Sans réglage' });
  assert.equal(latestOf(db, other.id), '17:00');
  const late = await model.create({ name: 'Arrivée tardive', defaultCheckIn: '18:30' });
  assert.equal(latestOf(db, late.id), '18:30', 'a default arrival later than 17:00 is the latest arrival');
});

test('the latest arrival is a HH:MM time', () => {
  assert.equal(validatePropertyInput({ latestCheckIn: '25:00' }).latestCheckIn, 'Heure invalide.');
  assert.equal(validatePropertyInput({ latestCheckIn: 'soir' }).latestCheckIn, 'Heure invalide.');
  assert.deepEqual(validatePropertyInput({ latestCheckIn: '20:00' }), {});
});

test('the latest arrival is never before the default arrival', () => {
  assert.ok(validatePropertyInput({ defaultCheckIn: '16:00', latestCheckIn: '15:30' }).latestCheckIn);
  assert.deepEqual(validatePropertyInput({ defaultCheckIn: '16:00', latestCheckIn: '16:00' }), {});
  const existing = { defaultCheckIn: '15:00', latestCheckIn: '20:00' };
  assert.deepEqual(validatePropertyInput({ defaultCheckIn: '21:00' }, existing), {}, 'moving the default past the stored latest is not refused on a field the save did not send');
  assert.ok(validatePropertyInput({ defaultCheckIn: '21:00', latestCheckIn: '19:00' }, existing).latestCheckIn, 'a latest arrival that is sent is still judged');
  assert.deepEqual(validatePropertyInput({ defaultCheckIn: '15:00', latestCheckIn: '20:00' }, existing), {});
});

test('M4 — a blank or absent latest arrival keeps the stored one; a default arrival moved past it lifts it', async () => {
  const db = freshDb();
  const model = propertiesModelModule.buildModel(db);
  const { id } = await model.create({ name: 'Nouveau', latestCheckIn: '21:30' });
  await model.update(id, { name: 'Nouveau', latestCheckIn: '' });
  assert.equal(latestOf(db, id), '21:30', 'blank is not 20:00');
  await model.update(id, { name: 'Nouveau', defaultCheckIn: '22:00' });
  assert.equal(latestOf(db, id), '22:00', 'lifted to the new default arrival');
  await model.update(id, { name: 'Nouveau', defaultCheckIn: '15:00' });
  assert.equal(latestOf(db, id), '22:00', 'and stays there');
});
