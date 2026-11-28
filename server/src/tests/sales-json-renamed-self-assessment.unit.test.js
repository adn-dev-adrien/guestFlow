// specs/platforms/platform-host-statement-and-commission-vat.md rule 29 (loop r1 C17, 2026-11-28): the journal preview colours the two
// self-assessment lines of an EU commission by their role, so an accountant's plan that renames their accounts keeps the tones.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db, inDays, createStay, rowOf, mark } = require('./ledgerFixture');
const { optionalPlugin, skipWithout } = require('../plugins/sdk/testing');
const { create: createModel } = optionalPlugin(() => require('../plugins/accounting-export/accountingModel'));
const { create: createController } = optionalPlugin(() => require('../plugins/accounting-export/controller'));
const { createAccountSettings, readTtcSplitFrom } = optionalPlugin(() => require('../plugins/accounting-export/settings'));

const BOOKS = { skip: skipWithout(['accounting-export']) };

test('renamed self-assessment accounts keep the commission_vat and vat tones', BOOKS, () => {
  const id = createStay({ platform: 'Booking', customPrice: 300, propertyId: 1 });
  db.prepare("INSERT INTO platforms (name, commissionVatRegime, hasVatOnCommission) VALUES ('Booking', 'eu_reverse_charge', 0) ON CONFLICT(name) DO UPDATE SET commissionVatRegime = 'eu_reverse_charge', hasVatOnCommission = 0").run();
  db.prepare('UPDATE reservations SET platformCommissionAmount = 50 WHERE id = ?').run(id);
  const paidDate = inDays(-3);
  const res = mark(id, { balancePaid: true, balancePaidDate: paidDate, expectedAmountCents: Math.round(rowOf(id).balanceAmount * 100) });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const plan = () => ({
    ...createAccountSettings(db).read(), ttcSplitFrom: readTtcSplitFrom(db), reverseChargeDeductibleAccount: '44566900', reverseChargeDueAccount: '44529900',
  });
  const [year, month] = paidDate.split('-').map(Number);
  let body = null;
  const out = { setHeader() {}, status() { return out; }, json(b) { body = b; return out; } };
  createController(createModel(db), { plan }).salesJson({ query: { year, month } }, out);
  const lines = body.entries.filter((e) => e.reservationId === id).flatMap((e) => e.lines);
  const self = lines.find((l) => l.compte === '44566900');
  const due = lines.find((l) => l.compte === '44529900');
  assert.ok(self && due, `the two renamed accounts are written: ${JSON.stringify(lines.map((l) => l.compte))}`);
  assert.equal(self.type, 'commission_vat');
  assert.equal(due.type, 'vat');
});
