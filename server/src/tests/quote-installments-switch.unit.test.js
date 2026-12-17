// specs/payments/quote-installments-switch.md — the per-devis switch and count (rules 1-13): the N-installment offer, what the switch follows, the 3-month
// rule, the save validation, the mail token, the boot step on stored templates, and the fiche plan cap.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const f = require('./ledgerFixture');
const devisModel = require('../domains/devis/models/devisModel');
const {
  offerInstallments, resolveQuoteInstallments, installmentControl, installmentsInputRefusal, countAtConversion, amountsAtConversion,
} = require('../domains/pricing/utils/quoteInstallmentOffer');
const { addDaysToIsoDate } = require('../domains/pricing/utils/devisHelpers');
const { installmentSuffix } = require('../domains/pricing/utils/transferReference');
const { MAX_COUNT } = require('../domains/pricing/utils/installmentPlan');
const { buildContext } = require('../domains/emails/utils/emailContextBuilder');
const { DEFAULT_TEMPLATES, QUOTE_SCHEDULE_OLD, QUOTE_SCHEDULE_NEW } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');
const { renderTemplate } = require('../shared/emailTemplateRenderer');
const { runQuoteInstallmentsSwitchMigration } = require('../migrations/quoteInstallmentsSwitchMigration');

const { db, inDays } = f;
f.seed();
db.prepare('UPDATE app_settings SET directDepositEnabled = 0, quoteInstallmentsEnabled = 1, quoteValidityDays = 30 WHERE id = 1').run();

const facts = (over = {}) => ({
  // date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
  enabled: true, direct: true, open: true, startDate: '2027-03-20', validUntil: '2026-12-20', today: '2026-12-13', totalAmount: 1200, referenceNumber: '2026-12-004', ...over,
}); // date-literal-ok

test('rule 8 — N = 2, 3, 6: dates A + round(k·T/N), whole-euro parts, the last absorbing the rest', () => {
  for (const [count, amounts] of [[2, [600, 600]], [3, [400, 400, 400]], [6, [200, 200, 200, 200, 200, 200]]]) {
    const offer = offerInstallments(facts({ count }));
    assert.equal(offer.installments.length, count);
    assert.deepEqual(offer.installments.map((i) => i.amount), amounts);
    assert.deepEqual(offer.installments.map((i) => i.number), Array.from({ length: count }, (_, k) => k + 1));
  }
  const six = offerInstallments(facts({ count: 6 })); // T = 90
  // date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
  assert.deepEqual(six.installments.map((i) => i.dueDate), ['2026-12-20', '2027-01-04', '2027-01-19', '2027-02-03', '2027-02-18', '2027-03-05']);
  assert.deepEqual(offerInstallments(facts({ count: 4, totalAmount: 1001 })).installments.map((i) => i.amount), [250, 250, 250, 251]);
});

test('rule 9 — names and references come from the shared helpers, the first being the Acompte', () => {
  const offer = offerInstallments(facts({ count: 4 }));
  assert.deepEqual(offer.installments.map((item) => item.label), ['Acompte', 'Échéance 2', 'Échéance 3', 'Solde']);
  offer.installments.forEach((item) => {
    assert.equal(item.suffix, installmentSuffix(item.number, 4));
    assert.equal(item.reference, `2026-12-004 ${installmentSuffix(item.number, 4)}`);
  });
  assert.equal(offer.installments[3].reference, '2026-12-004 SOLDE');
});

test('rules 2-3 — NULL follows the general setting, 1 / 0 are the operator\'s choice, the count defaults to 3', () => {
  assert.deepEqual(resolveQuoteInstallments({ stored: null, storedCount: null, general: true }), { enabled: true, count: 3 });
  assert.deepEqual(resolveQuoteInstallments({ stored: null, storedCount: null, general: false }), { enabled: false, count: 3 });
  assert.deepEqual(resolveQuoteInstallments({ stored: 1, storedCount: 5, general: false }), { enabled: true, count: 5 });
  assert.deepEqual(resolveQuoteInstallments({ stored: 0, storedCount: 2, general: true }), { enabled: false, count: 2 });
});

test('rule 3 — a count outside 2-6, or a switch that is neither null, 0 nor 1, is refused with a French message', () => {
  assert.match(installmentsInputRefusal({ quoteInstallmentsCount: 7 }), /entre 2 et 6/);
  assert.match(installmentsInputRefusal({ quoteInstallmentsCount: 1 }), /entre 2 et 6/);
  assert.match(installmentsInputRefusal({ quoteInstallmentsCount: 2.5 }), /entre 2 et 6/);
  assert.match(installmentsInputRefusal({ quoteInstallmentsOffered: 2 }), /activé ou coupé/);
  assert.equal(installmentsInputRefusal({ quoteInstallmentsOffered: null, quoteInstallmentsCount: null }), null);
  assert.equal(installmentsInputRefusal({ quoteInstallmentsOffered: 1, quoteInstallmentsCount: 6 }), null);
  assert.equal(installmentsInputRefusal({}), null);
});

test('rules 4, 6 — the control: the 3-month rule greys the switch, the notes say why', () => {
  const grey = installmentControl({ stored: 1, general: true, count: 3, eligible: false });
  assert.equal(grey.eligible, false);
  assert.equal(grey.note, 'Arrivée à moins de 3 mois de la validité du devis : paiement intégral seulement.');
  assert.equal(installmentControl({ general: true, eligible: true }).note, 'Suit le réglage général.');
  assert.equal(installmentControl({ general: false, eligible: true }).note, 'Réglage général coupé : à activer ici pour ce devis.');
  assert.equal(installmentControl({ stored: 1, general: false, eligible: true }).note, null);
  assert.equal(installmentControl({ stored: 1, eligible: true, changedSinceSent: true }).note, 'Le client a la version envoyée : renvoyer le devis.');
  assert.deepEqual([installmentControl({ eligible: true }).minCount, installmentControl({ eligible: true }).maxCount], [2, 6]);
  assert.equal(installmentControl({ stored: 1, open: false, eligible: false }).note, null, 'a converted devis carries no note');
});

test('rule 11 — countAtConversion keeps at most N installments and at most as many as days left', () => {
  const TODAY = '2026-12-13'; // date-literal-ok: the clock is injected
  const printed = [TODAY, '2026-12-20', '2027-01-10', '2027-02-01', '2027-03-01']; // date-literal-ok: fixed dates of a pure schedule computation
  const kept = (daysLeft) => countAtConversion({ printedDates: [addDaysToIsoDate(TODAY, -3), ...printed.slice(1)], startDate: addDaysToIsoDate(TODAY, daysLeft), today: TODAY });
  assert.equal(countAtConversion({ printedDates: printed, startDate: addDaysToIsoDate(TODAY, 170), today: TODAY }), 5, 'the printed Acompte date still holds: as printed');
  assert.equal(kept(170), 5);
  assert.equal(kept(3), 3, 'three days left: three installments');
  assert.equal(kept(2), 2);
  assert.equal(kept(1), 0);
  assert.deepEqual(amountsAtConversion([100, 100, 100, 100, 100], 3), [100, 100, 300]);
});

test('rule 13 — a plan created from the fiche is capped at 6', () => {
  assert.equal(MAX_COUNT, 6);
});

test('rules 2-3, 5, 6 — save: the fields are stored, a count of 7 is refused (400), the payload carries the schedule and the control', () => {
  const body = f.stayBody({ startDate: inDays(200), endDate: inDays(203), quoteInstallmentsOffered: 1, quoteInstallmentsCount: 4 });
  const created = devisModel.create(body);
  assert.ok(created.data, JSON.stringify(created));
  const id = created.data.id;
  const stored = db.prepare('SELECT quoteInstallmentsOffered AS o, quoteInstallmentsCount AS c FROM reservations WHERE id = ?').get(id);
  assert.deepEqual({ ...stored }, { o: 1, c: 4 });
  const offer = created.data.paymentOffer;
  assert.equal(offer.installments.length, 4);
  assert.equal(offer.control.on, true);
  assert.equal(offer.control.count, 4);
  assert.equal(offer.control.changedSinceSent, false);

  const refused = devisModel.update(id, { ...body, quoteInstallmentsCount: 7 });
  assert.equal(refused.status, 400);
  assert.match(refused.error, /entre 2 et 6/);
  assert.equal(db.prepare('SELECT quoteInstallmentsCount AS c FROM reservations WHERE id = ?').get(id).c, 4, 'nothing stored');

  const kept = devisModel.update(id, { ...body, quoteInstallmentsCount: undefined, quoteInstallmentsOffered: undefined });
  assert.equal(kept.ok, true, JSON.stringify(kept));
  assert.equal(kept.data.paymentOffer.installments.length, 4, 'an absent field keeps the stored choice');
});

test('rules 2, 6 — NULL follows the general setting; the switch off gives the full payment only; a change after the send is flagged', () => {
  const body = f.stayBody({ startDate: inDays(210), endDate: inDays(213) });
  const created = devisModel.create(body);
  assert.ok(created.data, JSON.stringify(created));
  const id = created.data.id;
  assert.equal(created.data.paymentOffer.installments.length, 3);
  assert.equal(created.data.paymentOffer.control.followsGeneral, true);

  db.prepare('UPDATE app_settings SET quoteInstallmentsEnabled = 0 WHERE id = 1').run();
  const followingOff = devisModel.findById(id).paymentOffer;
  assert.equal(followingOff.installments, null);
  assert.equal(followingOff.control.note, 'Réglage général coupé : à activer ici pour ce devis.');
  const on = devisModel.update(id, { ...body, quoteInstallmentsOffered: 1, quoteInstallmentsCount: 5 });
  assert.equal(on.data.paymentOffer.installments.length, 5, 'switched on by hand with the general setting off');
  db.prepare('UPDATE app_settings SET quoteInstallmentsEnabled = 1 WHERE id = 1').run();

  devisModel.recordOfferSnapshot(id);
  assert.equal(devisModel.findById(id).paymentOffer.control.changedSinceSent, false);
  assert.equal(JSON.parse(db.prepare('SELECT quoteOfferSnapshot AS s FROM reservations WHERE id = ?').get(id).s).control, undefined, 'the control is not printed in the snapshot');
  const changed = devisModel.update(id, { ...body, quoteInstallmentsOffered: 1, quoteInstallmentsCount: 3 });
  assert.equal(changed.data.paymentOffer.control.changedSinceSent, true);
  assert.equal(changed.data.paymentOffer.control.note, 'Le client a la version envoyée : renvoyer le devis.');
  const off = devisModel.update(id, { ...body, quoteInstallmentsOffered: 0 });
  assert.equal(off.data.paymentOffer.installments, null);
});

test('rule 4 — an arrival under 3 months after the validity keeps the stored switch but offers the full payment only', () => {
  const body = f.stayBody({ startDate: inDays(75), endDate: inDays(78), quoteInstallmentsOffered: 1, quoteInstallmentsCount: 4 });
  const created = devisModel.create(body);
  assert.ok(created.data, JSON.stringify(created));
  assert.equal(created.data.paymentOffer.installments, null);
  assert.equal(created.data.paymentOffer.control.eligible, false);
  assert.equal(db.prepare('SELECT quoteInstallmentsOffered AS o FROM reservations WHERE id = ?').get(created.data.id).o, 1);
});

const BANK = { companyName: 'Domaine Solio', companyIban: 'FR76 1234 5678', quoteInstallmentsEnabled: 1 };
// date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
const quote = { id: 0, kind: 'devis', devisNumber: '2026-12-004', startDate: '2027-03-20', endDate: '2027-03-23', validUntil: '2026-12-20', depositAmount: 0, balanceAmount: 1200, finalPrice: 1200, platform: 'direct' };
const mailOf = (reservation, lang = 'fr', settings = BANK) => {
  const context = buildContext({ reservation, client: { firstName: 'Pierre' }, property: { name: 'La Granja', nameArticle: 'à' }, settings, lang, today: '2026-12-13' }); // date-literal-ok: the clock is injected
  const t = DEFAULT_TEMPLATES.find((row) => row.stableKey === 'site_quote');
  return { context, text: renderTemplate({ subject: lang === 'en' ? t.subjectEn : t.subject, body: lang === 'en' ? t.bodyEn : t.body }, context).body };
};

test('rule 10 — quoteInstallmentsSchedule is one line per installment; the 2nd and 3rd tokens stay filled', () => {
  const { context, text } = mailOf({ ...quote, quoteInstallmentsOffered: 1, quoteInstallmentsCount: 4 });
  assert.equal(context.vars.quoteInstallmentsCount, '4');
  const lines = context.vars.quoteInstallmentsSchedule.split('\n');
  assert.equal(lines.length, 4);
  assert.match(lines[0], /^- Acompte : .*300.* avant le .* \(libellé : 2026-12-004 ACOMPTE\)$/);
  assert.match(lines[3], /\(libellé : 2026-12-004 ECH4\)$|\(libellé : 2026-12-004 [A-Z0-9]+\)$/);
  assert.match(context.vars.quoteInstallment2Reference, /2026-12-004/);
  assert.match(context.vars.quoteInstallment3Reference, /2026-12-004/);
  assert.match(text, /Option 2 — En 4 fois :\n- Acompte : /);
  assert.match(mailOf({ ...quote, quoteInstallmentsOffered: 1, quoteInstallmentsCount: 2 }, 'en').text, /Option 2 — 2 instalments:\n- Deposit: /);
  assert.equal(mailOf({ ...quote, quoteInstallmentsOffered: 0 }).context.vars.quoteInstallmentsSchedule, '');
});

test('rule 10 — the boot step adds the columns and swaps the verbatim 3-row block for the token; an edited body stays', () => {
  const memory = new Database(':memory:');
  memory.exec('CREATE TABLE reservations (id INTEGER PRIMARY KEY, quoteOfferSnapshot TEXT)');
  memory.exec('CREATE TABLE email_templates (id INTEGER PRIMARY KEY, stableKey TEXT, body TEXT, bodyEn TEXT)');
  const wrap = (block) => `Bonjour\n${block}\nMerci`;
  memory.prepare('INSERT INTO email_templates (stableKey, body, bodyEn) VALUES (?, ?, ?)').run('verbatim', wrap(QUOTE_SCHEDULE_OLD.fr), wrap(QUOTE_SCHEDULE_OLD.en));
  memory.prepare('INSERT INTO email_templates (stableKey, body, bodyEn) VALUES (?, ?, ?)').run('edited', wrap(`${QUOTE_SCHEDULE_OLD.fr} (ma version)`.replace('3 fois', '3 fois !')), 'Mine');
  const edited = memory.prepare("SELECT body FROM email_templates WHERE stableKey = 'edited'").get().body;

  assert.deepEqual(runQuoteInstallmentsSwitchMigration(memory).updated.length, 1);
  assert.deepEqual(memory.prepare('PRAGMA table_info(reservations)').all().map((c) => c.name).slice(-2), ['quoteInstallmentsOffered', 'quoteInstallmentsCount']);
  const row = memory.prepare("SELECT body, bodyEn FROM email_templates WHERE stableKey = 'verbatim'").get();
  assert.equal(row.body, wrap(QUOTE_SCHEDULE_NEW.fr));
  assert.equal(row.bodyEn, wrap(QUOTE_SCHEDULE_NEW.en));
  assert.equal(memory.prepare("SELECT body FROM email_templates WHERE stableKey = 'edited'").get().body, edited);
  assert.deepEqual(runQuoteInstallmentsSwitchMigration(memory).updated, [], 'a rerun changes nothing');
});

test('rule 10 — the shipped site_quote and its quote bodies hold the token, not the 3-row block', () => {
  const t = DEFAULT_TEMPLATES.find((row) => row.stableKey === 'site_quote');
  assert.ok(t.body.includes('{{quoteInstallmentsSchedule}}'));
  assert.ok(t.bodyEn.includes('{{quoteInstallmentsSchedule}}'));
  assert.ok(!t.body.includes('{{quoteInstallment3Amount}}'));
});

// specs/payments/quote-installments-switch.md rules 5-6 — the saved devis and the fiche's live quote read the same offer from the draft.
test('rule 5: devisPaymentOffer — the draft count gives N rows before any save; NULL follows the general setting', () => {
  const { devisPaymentOffer } = require('../domains/pricing/utils/quoteInstallmentOffer');
  // date-literal-ok: pure computation from fixed anchors, nothing compares with today
  const base = { direct: true, open: true, startDate: '2027-09-01', validUntil: '2026-12-30', today: '2026-12-17', totalAmount: 1200, devisNumber: '2026-12-004' };
  const five = devisPaymentOffer({ ...base, general: false, stored: 1, storedCount: 5 });
  assert.equal(five.installments.length, 5);
  assert.equal(five.control.on, true);
  assert.equal(five.control.count, 5);
  const followsOff = devisPaymentOffer({ ...base, general: false, stored: null });
  assert.equal(followsOff.installments, null);
  assert.equal(followsOff.control.on, false);
  const followsOn = devisPaymentOffer({ ...base, general: true, stored: null });
  assert.equal(followsOn.installments.length, 3);
  assert.equal(devisPaymentOffer({ ...base, general: true, stored: 0 }).installments, null);
});
