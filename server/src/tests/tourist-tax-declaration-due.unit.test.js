// specs/tourist-tax/tourist-tax-declaration-due-alert.md — the home's « Taxe de séjour à déclarer »: the (month, logement)
// declarations still to make, their lateness and their words. Stays sit in far-future months and the clock moves, like the
// sibling tourist-tax suites; every date below is derived from a month, never written as a calendar literal.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  db, respond, ADMIN, TODAY, NO_ACOMPTE, WITH_ACOMPTE, PLATFORM, S, fiche, pay,
} = require('./moneyLedgerFixture');
const installmentsController = require('../domains/payments/controllers/installmentsController');
const touristTaxReportModel = require('../domains/pricing/models/touristTaxReportModel');
const reportController = require('../domains/pricing/controllers/touristTaxReportController');
const financeController = require('../domains/finance/controllers/financeController');
const { CORE_SUMMARIES, PINNABLE_KEYS, buildAttention } = require('../domains/dashboard/utils/dashboardAttention');
const { coreAttentionSources } = require('../domains/dashboard/routes/dashboard');

const pad2 = (n) => String(n).padStart(2, '0');
// Each test owns a pair of months of its own (the fixture refuses a stay more than five years ahead), so two stays never fight for the same logement and dates.
let block = -1;
const monthsOfBlock = () => {
  block += 2;
  const now = new Date();
  return (k) => {
    const d = new Date(now.getFullYear(), now.getMonth() + block + k, 1);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
  };
};
const clockAt = (t, iso) => {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ['Date'], now: new Date(`${iso}T12:00:00`).getTime() });
};
const paidStay = (propertyId, month, extra = {}, platform = 'direct') => {
  const stay = fiche(propertyId, platform, { startDate: `${month}-10`, endDate: `${month}-12`, ...extra });
  pay(stay.id, S);
  return stay;
};
// The database is shared by the whole file: a test judges only the two months it owns.
const dueOn = (t, today, m) => {
  clockAt(t, today);
  const { lines } = touristTaxReportModel.getDeclarationsDue({ today });
  return { today, lines: lines.filter((l) => l.month === m(0) || l.month === m(1)) };
};
const reportOf = (month) => {
  const res = respond();
  reportController.getReport({ query: { period: 'month', month } }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  return res.body;
};

test('rule 1, 3: a finished month with an undeclared stay of ours is one line, amount = the report\'s remainingAmount', (t) => {
  const m = monthsOfBlock();
  paidStay(NO_ACOMPTE, m(0));
  const { lines } = dueOn(t, `${m(1)}-05`, m);
  assert.equal(lines.length, 1);
  const [line] = lines;
  assert.equal(line.month, m(0));
  assert.equal(line.propertyId, NO_ACOMPTE);
  assert.equal(line.propertyName, 'Sans acompte');
  assert.equal(line.staysCount, 1);
  const entry = reportOf(m(0)).byProperty.find((p) => p.propertyId === NO_ACOMPTE);
  assert.ok(entry.remainingAmount > 0);
  assert.equal(line.amount, entry.remainingAmount);
});

test('rule 6: the month label is French and capitalised', (t) => {
  const m = monthsOfBlock();
  paidStay(NO_ACOMPTE, m(0));
  const [line] = dueOn(t, `${m(1)}-05`, m).lines;
  const [year, month] = m(0).split('-');
  const names = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  const name = names[Number(month) - 1];
  assert.equal(line.monthLabel, `${name.charAt(0).toUpperCase()}${name.slice(1)} ${year}`);
});

test('rule 1: the current month never appears', (t) => {
  const m = monthsOfBlock();
  paidStay(NO_ACOMPTE, m(0));
  paidStay(WITH_ACOMPTE, m(1));
  const months = dueOn(t, `${m(1)}-20`, m).lines.map((l) => l.month);
  assert.deepEqual(months, [m(0)], 'm(1) is the current month: its own stay is left out');
});

test('rule 2: the sixth month back is read, the seventh is not', (t) => {
  const m = monthsOfBlock();
  paidStay(NO_ACOMPTE, m(0));
  assert.deepEqual(dueOn(t, `${m(6)}-20`, m).lines.map((l) => l.month), [m(0)]);
  assert.deepEqual(dueOn(t, `${m(7)}-20`, m).lines, []);
});

test('rule 3: with one of two stays declared, the line carries what remains, not the month\'s whole tax', (t) => {
  const m = monthsOfBlock();
  const declared = paidStay(NO_ACOMPTE, m(0));
  paidStay(NO_ACOMPTE, m(0), { startDate: `${m(0)}-20`, endDate: `${m(0)}-22` });
  clockAt(t, `${m(1)}-05`);
  const res = respond();
  financeController.setTouristTaxDeclared({ params: { reservationId: declared.id }, body: { declared: true, addedGuests: false } }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const { lines } = dueOn(t, `${m(1)}-05`, m);
  assert.equal(lines.length, 1);
  const entry = reportOf(m(0)).byProperty.find((p) => p.propertyId === NO_ACOMPTE);
  assert.ok(entry.remainingAmount > 0 && entry.remainingAmount < entry.amount);
  assert.equal(lines[0].amount, entry.remainingAmount);
});

test('rule 1: a stay listed but not declarable yet (an installment still due) raises no line', async (t) => {
  const m = monthsOfBlock();
  const stay = fiche(NO_ACOMPTE, 'direct', { startDate: `${m(0)}-10`, endDate: `${m(0)}-12` });
  const put = respond();
  await installmentsController.put({ params: { id: stay.id }, body: { count: 2 }, user: ADMIN }, put);
  assert.equal(put.statusCode, 200, JSON.stringify(put.body));
  const plan = db.prepare('SELECT id FROM reservation_installments WHERE reservationId = ? ORDER BY number').all(stay.id);
  const payInstallment = (installment) => {
    const res = respond();
    installmentsController.markPaid({ params: { id: stay.id, installmentId: installment.id }, body: { paidDate: TODAY, method: 'transfer' }, user: ADMIN }, res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  };
  payInstallment(plan[0]);
  clockAt(t, `${m(1)}-05`);
  const entry = reportOf(m(0)).byProperty.find((p) => p.propertyId === NO_ACOMPTE);
  assert.ok(entry && entry.toDeclareRowsCount > 0 && entry.declarableRowsCount === 0, JSON.stringify(entry));
  assert.deepEqual(dueOn(t, `${m(1)}-05`, m).lines, []);
  t.mock.timers.reset();
  payInstallment(plan[1]);
  assert.equal(dueOn(t, `${m(1)}-05`, m).lines.length, 1);
});

test('rule 1: a platform-remitted stay never counts', (t) => {
  const m = monthsOfBlock();
  paidStay(NO_ACOMPTE, m(0), { platformGrossAmount: 600 }, PLATFORM.remitted);
  assert.deepEqual(dueOn(t, `${m(1)}-05`, m).lines, []);
});

test('rule 1, 8: a declared stay leaves no line; declaring is what removes the line', (t) => {
  const m = monthsOfBlock();
  const stay = paidStay(NO_ACOMPTE, m(0));
  assert.equal(dueOn(t, `${m(1)}-05`, m).lines.length, 1);
  const res = respond();
  financeController.setTouristTaxDeclared({ params: { reservationId: stay.id }, body: { declared: true, addedGuests: false } }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(dueOn(t, `${m(1)}-05`, m).lines, []);
});

test('rule 7: two logements in a month are two lines, the newest month first, logements in report order', (t) => {
  const m = monthsOfBlock();
  paidStay(WITH_ACOMPTE, m(0));
  paidStay(NO_ACOMPTE, m(0));
  paidStay(WITH_ACOMPTE, m(1));
  const { lines } = dueOn(t, `${m(2)}-05`, m);
  assert.deepEqual(lines.map((l) => [l.month, l.propertyId]), [[m(1), WITH_ACOMPTE], [m(0), NO_ACOMPTE], [m(0), WITH_ACOMPTE]]);
});

test('rule 4: a line is not late on the 15th of the month after, late on the 16th', (t) => {
  const m = monthsOfBlock();
  paidStay(NO_ACOMPTE, m(0));
  assert.equal(dueOn(t, `${m(1)}-01`, m).lines[0].late, false);
  assert.equal(dueOn(t, `${m(1)}-15`, m).lines[0].late, false);
  assert.equal(dueOn(t, `${m(1)}-16`, m).lines[0].late, true);
  assert.equal(dueOn(t, `${m(2)}-01`, m).lines[0].late, true);
});

test('rule 4: across a year end, December is late from the 16th of January', (t) => {
  const now = new Date();
  const december = new Date(now.getFullYear() + 4, 11, 1);
  const month = `${december.getFullYear()}-12`;
  const next = `${december.getFullYear() + 1}-01`;
  const m = (k) => [month, next][k];
  paidStay(NO_ACOMPTE, month);
  assert.equal(dueOn(t, `${next}-15`, m).lines[0].late, false);
  assert.equal(dueOn(t, `${next}-16`, m).lines[0].late, true);
});

test('rule 6: the card words — one month, several months, « N en retard »', () => {
  const line = (month, monthLabel, amount, late, propertyId = 1) => ({ month, monthLabel, propertyId, propertyName: 'P', amount, staysCount: 1, late });
  const summary = CORE_SUMMARIES['tourist-tax-declaration'];
  const one = summary({ lines: [line('2026-11', 'Novembre 2026', 345.6, false)] });
  assert.equal(one.title, 'Taxe de séjour à déclarer');
  assert.equal(one.count, 1);
  assert.equal(one.detail, '', 'one line: its month and amount are in the list, never said twice (loop-dec finance-devis-9)');
  const oneLate = summary({ lines: [line('2026-11', 'Novembre 2026', 345.6, true)] });
  assert.deepEqual([oneLate.detail, oneLate.severity, oneLate.pinned], ['', 'urgent', true]);
  const two = summary({ lines: [line('2026-11', 'Novembre 2026', 300, false), line('2026-11', 'Novembre 2026', 45.6, false, 2)] });
  assert.equal(two.count, 2);
  assert.equal(two.detail.replace(/\s/g, ' '), 'Novembre 2026 · 345,60 €');
  const several = summary({ lines: [line('2026-11', 'N', 200, false), line('2026-10', 'O', 112, false), line('2026-09', 'S', 100, false)] });
  assert.equal(several.detail.replace(/\s/g, ' '), '3 mois · 412,00 €');
  const lateOnes = summary({ lines: [line('2026-11', 'N', 200, false), line('2026-10', 'O', 112, true), line('2026-09', 'S', 100, true)] });
  assert.equal(lateOnes.detail.replace(/\s/g, ' '), '3 mois · 412,00 € · 2 en retard');
});

test('rule 5: todo and not pinned while nothing is late; urgent and pinned once a line is', () => {
  const summary = CORE_SUMMARIES['tourist-tax-declaration'];
  const base = { month: '2026-11', monthLabel: 'Novembre 2026', propertyId: 1, propertyName: 'P', amount: 10, staysCount: 1 };
  const early = summary({ lines: [{ ...base, late: false }] });
  assert.equal(early.severity, 'todo');
  assert.equal(early.pinned, false);
  const late = summary({ lines: [{ ...base, late: false }, { ...base, propertyId: 2, late: true }] });
  assert.equal(late.severity, 'urgent');
  assert.equal(late.pinned, true);
  assert.ok(PINNABLE_KEYS.has('tourist-tax-declaration'));
  const entry = (summary) => [{ key: 'tourist-tax-declaration', rank: 30, summary }];
  assert.deepEqual(buildAttention(entry(late)).pinned.map((x) => x.key), ['tourist-tax-declaration'], 'a late line is unfolded above the day');
  const quiet = buildAttention(entry(early));
  assert.deepEqual(quiet.items.map((x) => x.key), ['tourist-tax-declaration']);
  assert.deepEqual(quiet.pinned, []);
});

test('rule 6: no line — the subject is absent', () => {
  const summary = CORE_SUMMARIES['tourist-tax-declaration'];
  assert.equal(summary({ lines: [] }), null);
  assert.equal(summary(null), null);
});

test('rule 9, 10: wired as a core source of rank 30, read by the admin-only attention endpoint', () => {
  const source = coreAttentionSources().find((s) => s.key === 'tourist-tax-declaration');
  assert.equal(source.rank, 30);
  assert.equal(typeof source.handler, 'function');
});

test('§4.3: the endpoint returns { today, lines } with the contract fields', (t) => {
  const m = monthsOfBlock();
  paidStay(NO_ACOMPTE, m(0));
  clockAt(t, `${m(1)}-05`);
  const res = respond();
  reportController.getDeclarationsDue({}, res);
  assert.equal(res.statusCode, 200);
  assert.equal(typeof res.body.today, 'string');
  assert.deepEqual(Object.keys(res.body.lines[0]).sort(), ['amount', 'late', 'month', 'monthLabel', 'propertyId', 'propertyName', 'staysCount']);
});
