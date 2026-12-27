// specs/emails/site-quote-email.md rule 14h — the recap's total of the quote and payment mails includes the tourist tax.
const test = require('node:test');
const assert = require('node:assert/strict');
const { testDb } = require('./testDb');
const { buildContext } = require('../domains/emails/utils/emailContextBuilder');
const { run } = require('../migrations/quoteTotalWithTouristTaxMigration');
const { emailAmount } = require('../shared/emailMoney');
const { DEFAULT_TEMPLATES } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');

const OLD_FR = '- Montant total du séjour : {{finalPrice}}';
const OLD_EN = '- Total stay amount: {{finalPrice}}';
const insert = (db, stableKey, body, bodyEn) => db.prepare(
  "INSERT INTO email_templates (stableKey, name, subject, body, dayOffset, sendMode, anchor, subjectEn, bodyEn) VALUES (?, 'Modèle', 'Sujet', ?, 0, 'manual', 'outsideStay', 'Subject', ?)",
).run(stableKey, body, bodyEn);

test('rule 14h — stayTotalWithTax adds the tourist tax to the stay price', () => {
  const reservation = { finalPrice: 840.1, touristTaxTotal: 12.2, startDate: '2027-07-01', endDate: '2027-07-08' };
  assert.equal(buildContext({ reservation }).vars.stayTotalWithTax, emailAmount(852.3, 'fr'));
  assert.equal(buildContext({ reservation: { ...reservation, touristTaxTotal: 0 } }).vars.stayTotalWithTax, emailAmount(840.1, 'fr'));
});

test('rule 14h — no default template still prints the total without the tourist tax', () => {
  DEFAULT_TEMPLATES.forEach((t) => {
    assert.ok(!String(t.body).includes(OLD_FR) && !String(t.bodyEn || '').includes(OLD_EN), t.stableKey);
  });
});

test('rule 14h — the migration swaps the shipped line only, in the five mails, and is idempotent', () => {
  const db = testDb();
  db.prepare("DELETE FROM email_templates WHERE stableKey IN ('site_quote', 'deposit_request', 'balance_reminder', 'full_request')").run();
  insert(db, 'site_quote', `Récap\n${OLD_FR}\nFin`, `Recap\n${OLD_EN}\nEnd`);
  insert(db, 'deposit_request', '- Montant total du séjour : {{finalPrice}} TTC', OLD_EN);
  insert(db, 'balance_reminder', 'Total : {{finalPrice}}', 'Total: {{finalPrice}}');
  insert(db, 'full_request', OLD_FR, OLD_EN);
  assert.deepEqual(run(db), { updated: 2 });
  const body = (key) => db.prepare('SELECT body, bodyEn FROM email_templates WHERE stableKey = ?').get(key);
  assert.deepEqual(body('site_quote'), {
    body: 'Récap\n- Montant total du séjour (taxe de séjour incluse) : {{stayTotalWithTax}}\nFin',
    bodyEn: 'Recap\n- Total stay amount (tourist tax included): {{stayTotalWithTax}}\nEnd',
  });
  assert.equal(body('deposit_request').body, '- Montant total du séjour (taxe de séjour incluse) : {{stayTotalWithTax}} TTC');
  assert.deepEqual(body('balance_reminder'), { body: 'Total : {{finalPrice}}', bodyEn: 'Total: {{finalPrice}}' });
  assert.deepEqual(body('full_request'), { body: OLD_FR, bodyEn: OLD_EN });
  assert.deepEqual(run(db), { updated: 0 });
});
