// specs/linen/bathrobe-stay-option.md rule 19 (§10, M4) — a bathrobe sold alone on an outside visit (a line of the visit's sale, not the equipment line the people already cover)
// is handed out on the visit's date: offered lines count, cancelled ones, a cancelled sale and a visit marked absent do not.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const fx = require('./outsideBookingFixture');
const { createEquipmentHandouts } = require('../equipmentHandouts');

const robe = fx.newOption({ title: 'Peignoir', price: 5, sellableExternally: 0 });
const cider = fx.newOption({ title: 'Cidre', price: 4, sellableExternally: 0 });
const bath = fx.newResource({ equipmentArticleRef: `option:${robe}`, equipmentIncludedExternal: 2, sessionMaxPeople: 8 });
const sauna = fx.newResource({ name: 'Sauna', sessionMaxPeople: 8 });

const visit = (resourceId, date, people, extra = '') => {
  const saleId = Number(fx.db.prepare("INSERT INTO standalone_sales (soldAt, status) VALUES ('2098-05-01', 'due')").run().lastInsertRowid);
  const id = Number(fx.db.prepare(`INSERT INTO resource_bookings (resourceId, date, startTime, endTime, people, saleRef${extra ? ', noShowAt' : ''}) VALUES (?, ?, '10:00', '11:00', ?, ?${extra ? ", datetime('now')" : ''})`)
    .run(resourceId, date, people, `standalone:${saleId}`).lastInsertRowid);
  return { id, saleId };
};
const line = (saleId, articleRef, quantity, { fulfilmentRef = null, offered = 0, cancelled = false } = {}) => fx.db.prepare(`INSERT INTO standalone_sale_lines
  (saleId, articleRef, label, quantity, offered, fulfilmentRef, cancelledAt) VALUES (?, ?, 'x', ?, ?, ?, ?)`)
  .run(saleId, articleRef, quantity, offered, fulfilmentRef, cancelled ? '2098-05-02' : null);

const list = (from = '2098-05-01', to = '2098-05-31') => createEquipmentHandouts(fx.db).list({ from, to })
  .filter((row) => row.optionId === robe).sort((a, b) => a.date.localeCompare(b.date) || a.units - b.units);

test('a bathrobe sold alone on a visit counts on the visit\'s date, whatever the resource', () => {
  const a = visit(bath, '2098-05-10', 0);
  line(a.saleId, `option:${robe}`, 2);
  const b = visit(sauna, '2098-05-11', 0);
  line(b.saleId, `option:${robe}`, 1);
  line(b.saleId, `option:${cider}`, 4);
  assert.deepEqual(list(), [
    { date: '2098-05-10', units: 2, optionId: robe, reservationId: null },
    { date: '2098-05-11', units: 1, optionId: robe, reservationId: null },
  ]);
});

test('the equipment line already covered by the people is not counted twice; an offered line counts, a cancelled one does not', () => {
  const v = visit(bath, '2098-05-20', 4);
  line(v.saleId, `option:${robe}`, 2, { fulfilmentRef: `hourly-slot:${v.id}:equipment` });
  line(v.saleId, `option:${robe}`, 1, { offered: 1 });
  line(v.saleId, `option:${robe}`, 3, { cancelled: true });
  assert.deepEqual(list('2098-05-20', '2098-05-20'), [
    { date: '2098-05-20', units: 1, optionId: robe, reservationId: null },
    { date: '2098-05-20', units: 4, optionId: robe, reservationId: null },
  ]);
});

test('a cancelled sale and a visit marked absent hand nothing out; a day outside the window neither', () => {
  const gone = visit(bath, '2098-05-25', 0);
  line(gone.saleId, `option:${robe}`, 2);
  fx.db.prepare("UPDATE standalone_sales SET status = 'cancelled' WHERE id = ?").run(gone.saleId);
  const absent = visit(bath, '2098-05-26', 0, 'absent');
  line(absent.saleId, `option:${robe}`, 2);
  assert.deepEqual(list('2098-05-25', '2098-05-26'), []);
  assert.deepEqual(list('2098-06-01', '2098-06-30'), []);
});
