const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb, insertRow, property, client, reservation, option } = require('./testDb');
const { buildModel } = require('../domains/reservations/models/purchaseReminderLinesModel');

// specs/options/option-purchase-reminder.md rules 3, 4, 6, 12.
const FROM = '2027-03-09'; // date-literal-ok: the model takes its window, never today
const TO = '2027-03-11'; // date-literal-ok: idem

function world() {
  const db = testDb();
  property(db, { id: 1, name: 'Gîte' });
  client(db, { id: 1, firstName: 'Léa', lastName: 'Dupont' });
  const board = option(db, { title: 'Planche M', purchaseReminder: 1 });
  const meal = option(db, { title: 'Repas', priceType: 'per_person', purchaseReminder: 1 });
  const other = option(db, { title: 'Ménage' });
  const stay = (over = {}) => reservation(db, { propertyId: 1, clientId: 1, startDate: FROM, endDate: '2027-03-14', adults: 2, children: 1, ...over }); // date-literal-ok: idem
  const add = (reservationId, optionId, over = {}) => insertRow(db, 'reservation_options', { reservationId, optionId, quantity: 1, ...over });
  const due = () => buildModel(db).dueLines({ from: FROM, to: TO }).map((l) => [l.key, l.optionId, l.date, l.quantity]);
  return { db, board, meal, other, stay, add, due };
}
const moments = (...list) => JSON.stringify(list.map(([date, done]) => ({ date, time: '19:30', done })));

test('a line without moments is due on the arrival day; an article without the switch never is', () => {
  const w = world();
  const id = w.stay();
  w.add(id, w.board, { quantity: 2 });
  w.add(id, w.other);
  assert.deepEqual(w.due(), [[id, w.board, FROM, 2]]);
  assert.deepEqual(buildModel(w.db).dueLines({ from: FROM, to: TO })[0], {
    source: 'stay', key: id, optionId: w.board, client: 'Léa Dupont', place: 'Gîte', url: `/reservations/${id}`, date: FROM, logDate: FROM, quantity: 2,
  });
});

test('moments: each day not ticked « fait », people served × moments of the day for a per-person article', () => {
  const w = world();
  const id = w.stay();
  const two = JSON.stringify([{ date: TO, time: '12:00' }, { date: TO, time: '19:30' }, { date: '2027-03-10', time: '19:30', done: true }, { date: '2027-03-13', time: '19:30' }]); // date-literal-ok: idem
  w.add(id, w.meal, { cardOccurrences: two });
  assert.deepEqual(w.due(), [[id, w.meal, TO, 6]], 'the whole party (3), twice that day');
  w.db.prepare('UPDATE reservation_options SET cardPersons = 2').run();
  assert.deepEqual(w.due(), [[id, w.meal, TO, 4]]);
  w.db.prepare('UPDATE reservation_options SET cardOccurrences = ?').run(moments([TO, true]));
  assert.deepEqual(w.due(), [], 'every moment done: nothing, not even on the arrival day');
});

test('a devis and a cancelled stay never count', () => {
  const w = world();
  w.add(w.stay({ kind: 'devis' }), w.board);
  w.add(w.stay({ kind: 'cancelled' }), w.board);
  w.add(w.stay({ cancelledAt: '2027-03-01 10:00:00' }), w.board); // date-literal-ok: idem
  assert.deepEqual(w.due(), []);
});

test('quantities read the units billed: the people of the line\'s own property, a share per day, the persons of an undated line', () => {
  const w = world();
  property(w.db, { id: 2, name: 'Estiva' });
  const id = w.stay({ adults: 8, children: 0 });
  const evening = moments(['2027-03-10', false]); // date-literal-ok: idem
  w.add(id, w.meal, { cardOccurrences: evening, billedUnits: 6, propertyId: 1 });
  w.add(id, w.meal, { cardOccurrences: evening, billedUnits: 2, propertyId: 2 });
  const lines = buildModel(w.db).dueLines({ from: FROM, to: TO });
  assert.deepEqual(lines.map((l) => [l.place, l.quantity]), [['Gîte', 6], ['Estiva', 2]]);

  const other = w.stay({ adults: 4, children: 0 });
  w.add(other, w.board, { quantity: 2, billedUnits: 2, cardOccurrences: moments(['2027-03-10', false], [TO, false]) }); // date-literal-ok: idem
  w.add(other, w.meal, { quantity: 1, billedUnits: 4 });
  assert.deepEqual(w.due().filter(([key]) => key === other), [[other, w.board, '2027-03-10', 1], [other, w.board, TO, 1], [other, w.meal, FROM, 4]]); // date-literal-ok: idem
});

test('rule 8 — an undated board ordered during the stay is due at once, logged under the arrival day; not after the stay', () => {
  const w = world();
  const id = w.stay({ startDate: '2027-03-07' }); // date-literal-ok: idem
  w.add(id, w.board);
  w.add(w.stay({ startDate: '2027-03-01', endDate: '2027-03-08' }), w.board); // date-literal-ok: idem
  assert.deepEqual(buildModel(w.db).dueLines({ from: FROM, to: TO }).map((l) => [l.key, l.date, l.logDate]), [[id, FROM, '2027-03-07']]); // date-literal-ok: idem
});
