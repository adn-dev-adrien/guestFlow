// specs/payments/deposit-blocks-the-dates.md rules 28-29 — « jusqu'au » for a payment date, one dates sentence, and the boot step that
// brings the stored templates to the new wording while leaving an operator's own edit alone.
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');

const { DEFAULT_TEMPLATES, QUOTE_SCHEDULE_OLD, QUOTE_SCHEDULE_PREVIOUS, QUOTE_SCHEDULE_NEW, QUOTE_CHOICES_FR, QUOTE_CHOICES_EN, QUOTE_CHOICES_PREVIOUS } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');
const { datesNotHeldSentence } = require('../domains/emails/utils/datesNotHeldSentence');
const { runPaymentDueUntilWordingMigration } = require('../migrations/paymentDueUntilWordingMigration');
const { runQuoteChoicesLinkPlacementMigration } = require('../migrations/quoteChoicesLinkPlacementMigration');

const byKey = (key) => DEFAULT_TEMPLATES.find((t) => t.stableKey === key);

test('the sentence names the deposit, the stay, or either, in both languages', () => {
  assert.equal(datesNotHeldSentence('deposit', 'fr'), 'Tant que l\'acompte n\'est pas réglé, vos dates ne sont pas bloquées : elles restent disponibles et d\'autres voyageurs peuvent les réserver.');
  assert.match(datesNotHeldSentence('stay', 'fr'), /^Tant que le séjour n'est pas réglé/);
  assert.match(datesNotHeldSentence('both', 'fr'), /^Tant que le paiement intégral ou l'acompte n'est pas réglé/);
  assert.equal(datesNotHeldSentence('deposit', 'en'), 'Until the deposit is paid, your dates are not held: they remain available and other guests may book them.');
  assert.match(datesNotHeldSentence('both', 'en'), /^Until the full payment or the deposit is paid/);
});

test('no shipped payment template says « avant le » / « before » a payment date, nor the dates sentence twice', () => {
  for (const t of DEFAULT_TEMPLATES) {
    for (const [lang, text] of [['fr', t.body], ['en', t.bodyEn]]) {
      if (typeof text !== 'string') continue;
      assert.doesNotMatch(text, /avant le \{\{[a-zA-Z0-9]*(?:Due|Date)/, `${t.stableKey} ${lang}`);
      assert.doesNotMatch(text, /before \{\{[a-zA-Z0-9]*DueDate/, `${t.stableKey} ${lang}`);
      assert.doesNotMatch(text, /bloque vos dates|secures your dates|pas encore bloquées|not held yet/, `${t.stableKey} ${lang}`);
    }
  }
  const quote = byKey('site_quote');
  assert.equal(quote.body.split('{{datesNotHeldNotice}}').length - 1, 1);
  assert.equal(quote.bodyEn.split('{{datesNotHeldNotice}}').length - 1, 1);
});

function seed(rows) {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE email_templates (id INTEGER PRIMARY KEY, stableKey TEXT, name TEXT, subject TEXT, subjectEn TEXT, body TEXT, bodyEn TEXT)');
  const insert = db.prepare('INSERT INTO email_templates (stableKey, subject, subjectEn, body, bodyEn) VALUES (?, ?, ?, ?, ?)');
  for (const r of rows) insert.run(r.stableKey, r.subject, r.subjectEn, r.body, r.bodyEn);
  return db;
}

// What the shipped templates said before this change, rebuilt from the current ones.
const OLD = {
  balance_request: (t) => ({ body: t.body.replace('(jusqu\'au {{balanceDueDate}})', '(avant le {{balanceDueDate}})'), bodyEn: t.bodyEn.replace('(due by {{balanceDueDate}})', '(before {{balanceDueDate}})') }),
  deposit_request: (t) => ({
    body: t.body.replace(datesNotHeldSentence('deposit', 'fr'), 'Important : le règlement de l\'acompte bloque vos dates. Tant qu\'il n\'est pas payé, les dates restent disponibles et peuvent être réservées par un autre client.'),
    bodyEn: t.bodyEn.replace(datesNotHeldSentence('deposit', 'en'), 'Important: paying the deposit secures your dates. Until it is paid, the dates remain available and may be booked by another guest.'),
  }),
  installment_overdue: (t) => ({
    subject: 'Rappel : votre {{installmentLabel}} du {{installmentDueDate}}',
    subjectEn: 'Reminder: your {{installmentLabel}} due on {{installmentDueDate}}',
    body: t.body.replace('à régler jusqu\'au {{installmentDueDate}}', 'prévue le {{installmentDueDate}}'),
    bodyEn: t.bodyEn.replace('due by {{installmentDueDate}}', 'due on {{installmentDueDate}}'),
  }),
  installment_upcoming: (t) => ({
    body: t.body.replace('est à régler jusqu\'au {{installmentDueDate}}', 'arrive le {{installmentDueDate}}'),
    bodyEn: t.bodyEn.replace('due by {{installmentDueDate}}', 'due on {{installmentDueDate}}'),
  }),
  site_quote: (t) => ({
    body: t.body.replace('{{datesNotHeldNotice}}', 'Vos dates ne sont pas encore bloquées : elles le seront {{#if isSinglePayment}}au règlement du séjour{{else}}au règlement de l\'acompte{{/if}}.')
      .replace('jusqu\'au {{quoteFullDueDate}}', 'avant le {{quoteFullDueDate}}')
      .replace(QUOTE_CHOICES_FR, QUOTE_CHOICES_PREVIOUS.fr.replace(QUOTE_SCHEDULE_NEW.fr, QUOTE_SCHEDULE_PREVIOUS.fr)),
    bodyEn: t.bodyEn.replace('{{datesNotHeldNotice}}', 'Your dates are not held yet: they will be once {{#if isSinglePayment}}the stay is paid{{else}}the deposit is paid{{/if}}.')
      .replace('due by {{quoteFullDueDate}}', 'before {{quoteFullDueDate}}')
      .replace(QUOTE_CHOICES_EN, QUOTE_CHOICES_PREVIOUS.en.replace(QUOTE_SCHEDULE_NEW.en, QUOTE_SCHEDULE_PREVIOUS.en)),
  }),
  full_request: (t) => ({
    body: t.body.replace(datesNotHeldSentence('stay', 'fr'), 'Important : le règlement bloque vos dates. Tant qu\'il n\'est pas payé, les dates restent disponibles et peuvent être réservées par un autre client.'),
    bodyEn: t.bodyEn.replace(datesNotHeldSentence('stay', 'en'), 'Important: paying secures your dates. Until it is paid, they remain available and may be booked by another guest.'),
  }),
};

test('the boot step brings every old shipped template to the current default, and a rerun changes nothing', () => {
  const rows = Object.entries(OLD).map(([stableKey, old]) => {
    const t = byKey(stableKey);
    const before = { subject: t.subject, subjectEn: t.subjectEn, body: t.body, bodyEn: t.bodyEn, ...old(t) };
    assert.notDeepEqual(before, { subject: t.subject, subjectEn: t.subjectEn, body: t.body, bodyEn: t.bodyEn }, `${stableKey} really differs from the old copy`);
    return { stableKey, ...before };
  });
  const db = seed(rows);
  const first = runPaymentDueUntilWordingMigration(db);
  assert.equal(first.updated.length, rows.length);
  assert.deepEqual(first.edited, []);
  runQuoteChoicesLinkPlacementMigration(db); // the quote's choices block moves after the wording swap, as at boot
  for (const { stableKey } of rows) {
    const t = byKey(stableKey);
    assert.deepEqual(db.prepare('SELECT subject, subjectEn, body, bodyEn FROM email_templates WHERE stableKey = ?').get(stableKey),
      { subject: t.subject, subjectEn: t.subjectEn, body: t.body, bodyEn: t.bodyEn }, stableKey);
  }
  assert.deepEqual(runPaymentDueUntilWordingMigration(db).updated, []);
});

test('the pre-schedule 3-row block also lands on the current one', () => {
  const db = seed([{ stableKey: 'site_quote', subject: 's', subjectEn: 's', body: `A\n${QUOTE_SCHEDULE_OLD.fr}\nZ`, bodyEn: `A\n${QUOTE_SCHEDULE_OLD.en}\nZ` }]);
  runPaymentDueUntilWordingMigration(db);
  const row = db.prepare('SELECT body FROM email_templates').get();
  assert.doesNotMatch(row.body, /avant le|bloque vos dates/);
});

test('an operator\'s own edit is left alone and named', () => {
  const mine = 'Bonjour, payez avant le {{depositDueDate}} svp, vos dates sont bloquées dès le versement.';
  const db = seed([{ stableKey: 'deposit_request', subject: 's', subjectEn: 's', body: mine, bodyEn: 'Mine' }]);
  const result = runPaymentDueUntilWordingMigration(db);
  assert.deepEqual(result.updated, []);
  assert.deepEqual(result.edited, ['deposit_request']);
  assert.equal(db.prepare('SELECT body FROM email_templates').get().body, mine);
});

// Rule 28 — a single-payment devis (no acompte) that also offers the installments names both choices, as its PDF does.
test('rule 28 — a devis without acompte offering installments says « le paiement intégral ou l\'acompte »', () => {
  const { buildContext } = require('../domains/emails/utils/emailContextBuilder');
  // date-literal-ok: the clock is injected, fixed dates of a pure schedule computation
  const devis = { id: 0, kind: 'devis', devisNumber: '2026-12-004', startDate: '2027-03-20', endDate: '2027-03-23', validUntil: '2026-12-20', depositAmount: 0, balanceAmount: 1240, finalPrice: 1240, platform: 'direct', adults: 2 };
  const build = (settings) => buildContext({ reservation: devis, client: { firstName: 'Pierre' }, property: { name: 'La Granja', nameArticle: 'à', depositEnabled: 0 }, settings, today: '2026-12-13' }); // date-literal-ok: injected clock
  assert.equal(build({ quoteInstallmentsEnabled: 1 }).vars.datesNotHeldNotice, datesNotHeldSentence('both', 'fr'));
  assert.equal(build({ quoteInstallmentsEnabled: 0 }).vars.datesNotHeldNotice, datesNotHeldSentence('stay', 'fr'));
});
