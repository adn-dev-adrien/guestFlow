// specs/payments/quote-full-or-installments.md rules 12-13 — the bank-transfer block of every mail that asks for money, and the quote's two choices:
// the context carries IBAN, BIC, holder and the reference of THIS payment (absent without an IBAN), the offer variables and the two link slots.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildContext } = require('../domains/emails/utils/emailContextBuilder');
const { DEFAULT_TEMPLATES } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');
const { renderTemplate } = require('../shared/emailTemplateRenderer');
const { FLAGS, VARIABLES } = require('../domains/emails/utils/templateTokens');

const TODAY = '2026-12-13'; // date-literal-ok: the clock is injected
const BANK = { companyName: 'Domaine Solio', companyIban: 'FR76 1234 5678', companyBic: 'QNTOFRP1XXX', companyBankName: 'Domaine Solio SARL' };
// date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
const devis = { id: 0, kind: 'devis', devisNumber: '2026-12-004', startDate: '2027-03-20', endDate: '2027-03-23', validUntil: '2026-12-20', depositAmount: 0, balanceAmount: 1240, finalPrice: 1240, platform: 'direct', adults: 2 };
// date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
const stay = { id: 0, kind: 'reservation', reservationNumber: '202612007', startDate: '2027-03-20', endDate: '2027-03-23', depositAmount: 300, balanceAmount: 940, finalPrice: 1240, platform: 'direct', adults: 2 };

const build = (reservation, settings, extra = {}) => buildContext({
  reservation, client: { firstName: 'Pierre' }, property: { name: 'La Granja', nameArticle: 'à' }, settings, today: TODAY, ...extra,
});
const render = (stableKey, context, lang = 'fr') => {
  const t = DEFAULT_TEMPLATES.find((row) => row.stableKey === stableKey);
  return renderTemplate({ subject: lang === 'en' ? t.subjectEn : t.subject, body: lang === 'en' ? t.bodyEn : t.body }, context).body;
};

test('rule 13 — with an IBAN the context carries the bank block; the reference is the one of this payment', () => {
  const { vars, flags } = build(stay, BANK);
  assert.equal(flags.bankTransfer, true);
  assert.equal(vars.bankIban, 'FR76 1234 5678');
  assert.equal(vars.bankBic, 'QNTOFRP1XXX');
  assert.equal(vars.bankAccountName, 'Domaine Solio SARL');
  assert.equal(vars.transferReference, '202612007 ACOMPTE', 'an unpaid acompte is what is asked');
});

test('rule 13 — the default reference follows what is asked: acompte, solde, paiement intégral, an installment', () => {
  assert.equal(build({ ...stay, depositPaid: 1 }, BANK).vars.transferReference, '202612007 SOLDE');
  assert.equal(build({ ...stay, depositAmount: 0, balanceAmount: 1240 }, BANK).vars.transferReference, '202612007 INTEGRAL');
  // date-literal-ok: fixed dates of a pure schedule computation, nothing compares with today
  const installment = { number: 3, count: 3, amount: 414, dueDate: '2027-02-18', schedule: [{ number: 3, dueDate: '2027-02-18', amount: 414, paid: false }] };
  assert.equal(build(stay, BANK, { installment }).vars.transferReference, '202612007 SOLDE');
});

test('rule 13 — without an IBAN there is no block: the flag is off and the reference empty', () => {
  const { vars, flags } = build(stay, { companyName: 'Solio' });
  assert.equal(flags.bankTransfer, false);
  assert.equal(vars.bankIban, '');
  assert.equal(vars.transferReference, '');
  assert.doesNotMatch(render('deposit_request', build(stay, { companyName: 'Solio' })), /IBAN|virement/);
});

test('rule 13 — every mail that asks for money prints the block, in French and in English, with the libellé of that very payment', () => {
  const context = build(stay, BANK);
  for (const key of ['deposit_request', 'deposit_reminder', 'balance_request', 'balance_reminder', 'full_request', 'installment_request']) {
    const fr = render(key, context);
    assert.match(fr, /Vous pouvez aussi régler par virement :\n- IBAN : FR76 1234 5678\n- BIC : QNTOFRP1XXX\n- Libellé du virement : 202612007 ACOMPTE\n/, key);
    const en = render(key, context, 'en');
    assert.match(en, /You can also pay by bank transfer:\n- IBAN: FR76 1234 5678\n- BIC: QNTOFRP1XXX\n- Transfer reference: 202612007 ACOMPTE\n/, key);
    assert.ok(fr.indexOf('virement') < fr.indexOf('Pour toute question'), `${key}: right before the closing paragraph`);
  }
});

test('rules 6-8, 12 — a devis that offers installments carries the two choices and the references; none otherwise', () => {
  const offered = build(devis, { ...BANK, quoteInstallmentsEnabled: 1 });
  assert.equal(offered.flags.offersInstallments, true);
  assert.equal(offered.vars.quoteFullReference, '2026-12-004 INTEGRAL');
  assert.equal(offered.vars.quoteInstallment1Reference, '2026-12-004 ACOMPTE');
  assert.equal(offered.vars.quoteInstallment3Reference, '2026-12-004 SOLDE');
  assert.match(offered.vars.quoteInstallment1Amount, /413/);
  assert.equal(offered.vars.transferReference, '2026-12-004 INTEGRAL', 'the block\'s own libellé is the full payment\'s');
  const text = render('site_quote', offered);
  assert.match(text, /Option 1 — Paiement intégral/);
  assert.match(text, /Option 2 — En 3 fois :\n- Acompte : .*\(libellé : 2026-12-004 ACOMPTE\)\n- /);
  assert.doesNotMatch(text, /Contactez-nous, nous mettons en place un échéancier/);
  assert.match(render('site_quote', offered, 'en'), /Option 2 — 3 instalments:/);

  const off = build(devis, { ...BANK, quoteInstallmentsEnabled: 0 });
  assert.equal(off.flags.offersInstallments, false);
  assert.equal(off.vars.quoteInstallment1Reference, '');
  assert.doesNotMatch(render('site_quote', off), /Option 2|3 fois/);
  assert.match(render('site_quote', off), /Libellé du virement : 2026-12-004 INTEGRAL/);
});

test('rule 12 — the two link slots are empty-safe until the send fills them', () => {
  const { vars, flags } = build(devis, { ...BANK, quoteInstallmentsEnabled: 1 });
  assert.equal(vars.fullPaymentLink, '');
  assert.equal(vars.depositInstallmentLink, '');
  assert.equal(flags.hasFullPaymentLink, false);
  assert.equal(flags.hasDepositInstallmentLink, false);
  const filled = build(devis, { ...BANK, quoteInstallmentsEnabled: 1 });
  filled.vars.fullPaymentLink = 'https://pay.example/full';
  filled.vars.depositInstallmentLink = 'https://pay.example/acompte';
  filled.flags.hasFullPaymentLink = true;
  filled.flags.hasDepositInstallmentLink = true;
  const text = render('site_quote', filled);
  assert.match(text, /Payer la totalité en ligne : https:\/\/pay.example\/full/);
  assert.match(text, /Payer l'acompte en ligne : https:\/\/pay.example\/acompte/);
});

test('the catalogue knows every new variable and flag', () => {
  const names = new Set([...VARIABLES, ...FLAGS].map((entry) => entry.name));
  const { vars, flags } = build(devis, { ...BANK, quoteInstallmentsEnabled: 1 });
  for (const key of ['bankIban', 'bankBic', 'bankAccountName', 'transferReference', 'fullPaymentLink', 'depositInstallmentLink', 'quoteFullAmount', 'quoteInstallment2DueDate', 'quoteInstallment3Reference']) {
    assert.ok(key in vars && names.has(key), key);
  }
  for (const key of ['bankTransfer', 'offersInstallments', 'hasFullPaymentLink', 'hasDepositInstallmentLink']) {
    assert.ok(key in flags && names.has(key), key);
  }
});
