// specs/emails/site-quote-email.md rule 14h — the recap's total of the quote, payment and confirmation mails includes the tourist tax.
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
  // date-literal-ok: the stay dates only feed the night count, nothing compares them with today
  const reservation = { finalPrice: 840.1, touristTaxTotal: 12.2, startDate: '2027-07-01', endDate: '2027-07-08' };
  assert.equal(buildContext({ reservation }).vars.stayTotalWithTax, emailAmount(852.3, 'fr'));
  assert.equal(buildContext({ reservation: { ...reservation, touristTaxTotal: 0 } }).vars.stayTotalWithTax, emailAmount(840.1, 'fr'));
});

test('rule 14h — a tax settled on arrival is named beside the total, so it still meets acompte + solde', () => {
  // date-literal-ok: the stay dates only feed the night count, nothing compares them with today
  const stay = { finalPrice: 840, touristTaxTotal: 12.6, startDate: '2027-07-01', endDate: '2027-07-08' };
  const total = (reservation, lang) => buildContext({ reservation, lang }).vars.stayTotalWithTax;
  const onSite = `${emailAmount(852.6, 'fr')} (dont ${emailAmount(12.6, 'fr')} de taxe de séjour à régler sur place)`;
  assert.equal(total({ ...stay, touristTaxInComplement: 1 }), onSite);
  assert.equal(total({ ...stay, touristTaxInComplement: 1 }, 'en'), `${emailAmount(852.6, 'en')} (of which ${emailAmount(12.6, 'en')} tourist tax paid on site)`);
  assert.equal(total({ ...stay, platform: 'Booking.com', touristTaxModeSnapshot: 'owner' }), onSite, 'a named channel that does not collect it');
  assert.equal(total({ ...stay, platform: 'Booking.com', touristTaxModeSnapshot: 'platform_reversed' }), emailAmount(852.6, 'fr'), 'the platform collects it');
  assert.equal(total({ ...stay, platform: 'direct' }), emailAmount(852.6, 'fr'), 'a direct stay pays it with the acompte and the solde');
  assert.equal(total({ ...stay, touristTaxTotal: 0, touristTaxInComplement: 1 }), emailAmount(840, 'fr'), 'no tax, no mention');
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
  insert(db, 'deposit_request', `{{/if}}${OLD_FR}\n- Montant total du séjour : {{finalPrice}} TTC`, OLD_EN);
  insert(db, 'balance_reminder', 'Total : {{finalPrice}}', 'Total: {{finalPrice}}');
  insert(db, 'full_request', OLD_FR, OLD_EN);
  assert.deepEqual(run(db), { updated: 2 });
  const body = (key) => db.prepare('SELECT body, bodyEn FROM email_templates WHERE stableKey = ?').get(key);
  assert.deepEqual(body('site_quote'), {
    body: 'Récap\n- Montant total du séjour (taxe de séjour incluse) : {{stayTotalWithTax}}\nFin',
    bodyEn: 'Recap\n- Total stay amount (tourist tax included): {{stayTotalWithTax}}\nEnd',
  });
  assert.equal(body('deposit_request').body, '{{/if}}- Montant total du séjour (taxe de séjour incluse) : {{stayTotalWithTax}}\n- Montant total du séjour : {{finalPrice}} TTC');
  assert.deepEqual(body('balance_reminder'), { body: 'Total : {{finalPrice}}', bodyEn: 'Total: {{finalPrice}}' });
  assert.deepEqual(body('full_request'), { body: OLD_FR, bodyEn: OLD_EN });
  assert.deepEqual(run(db), { updated: 0 });
});

test('rule 14h — no default mail prints a stay amount without the tourist tax', () => {
  DEFAULT_TEMPLATES.forEach((t) => {
    assert.ok(!`${t.subject}${t.body}${t.subjectEn || ''}${t.bodyEn || ''}`.includes('{{finalPrice}}'), t.stableKey);
  });
});

test('rule 14h — the confirmation\'s stored amount line gets the total, its condition kept', () => {
  const db = testDb();
  db.prepare("DELETE FROM email_templates WHERE stableKey = 'reservation_confirmation'").run();
  insert(db, 'reservation_confirmation',
    '{{/if}}- Montant du séjour : {{finalPrice}}\n\nSuite',
    '{{/if}}{{#if isDirectStay}}- Stay amount: {{finalPrice}}\n{{/if}}');
  assert.deepEqual(run(db), { updated: 1 });
  assert.deepEqual(db.prepare("SELECT body, bodyEn FROM email_templates WHERE stableKey = 'reservation_confirmation'").get(), {
    body: '{{/if}}- Montant total du séjour (taxe de séjour incluse) : {{stayTotalWithTax}}\n\nSuite',
    bodyEn: '{{/if}}{{#if isDirectStay}}- Total stay amount (tourist tax included): {{stayTotalWithTax}}\n{{/if}}',
  });
  assert.deepEqual(run(db), { updated: 0 });
});
