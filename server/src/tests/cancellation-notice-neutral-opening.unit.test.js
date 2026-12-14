// specs/payments/payment-schedule-and-cancellation.md rule 63 (audit R45-DB-L2) — the seeded cancellation notice opened with
// « Faute de règlement du solde, … » (« As the balance was not paid, … ») for every cancellation: a guest who paid in
// full and phoned to cancel was told in writing the stay was cancelled for non-payment. The seed opens neutral.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../database');
const { DEFAULT_TEMPLATES } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');

const NEW_FR = 'Nous avons le regret de vous informer que votre séjour {{propertyWithArticle}} est annulé.';
const NEW_EN = 'We are sorry to inform you that your stay at {{propertyWithArticle}} has been cancelled.';

const seeded = DEFAULT_TEMPLATES.find((t) => t.stableKey === 'cancellation_notice');
const stored = () => db.prepare("SELECT id, body, bodyEn, sendMode, enabled FROM email_templates WHERE stableKey = 'cancellation_notice'").get();

test('rule 63 — the seeded notice gives no reason for the cancellation, in French and in English', () => {
  assert.ok(seeded.body.includes(NEW_FR));
  assert.ok(seeded.bodyEn.includes(NEW_EN));
  assert.doesNotMatch(seeded.body, /règlement|impayé/i);
  assert.doesNotMatch(seeded.bodyEn, /not paid|unpaid/i);
});

test('rule 63 — a fresh install stores the neutral opening', () => {
  const row = stored();
  assert.ok(row.body.includes(NEW_FR));
  assert.ok(row.bodyEn.includes(NEW_EN));
});
