/**
 * One-shot (specs/emails/session-confirmation-warm-and-calendar.md rule 7): the two confirmations a bath visitor gets — `session_booking_confirmation` and `voucher_use_confirmation` —
 * moved to a warm text (first name, a welcoming sentence, « Votre arrivée », what to bring). A template is rewritten, subject and body, French and English, only where each of the four
 * stored fields is still, byte for byte, the previous default (the texts of specs/emails/outside-stay-email-log.md rule 23); a template the operator reworded — even in one field — is left as is.
 * Idempotent: once rewritten, the stored text is the new default, which is not the previous one. Returns the number of templates rewritten.
 */

const SESSION_BOOKING_SUBJECT = 'Votre séance du {{sessionDate}} est réservée';
const SESSION_BOOKING_BODY = [
  'Bonjour,',
  '',
  'Votre séance est réservée : {{resourceName}}.',
  'Le {{sessionWhen}}, pour {{sessionPeople}}.',
  '{{#if hasCompanyAddress}}',
  'Adresse : {{companyAddress}}',
  '{{/if}}',
  '{{sessionRecap}}',
  '',
  'Vous avez accepté les conditions générales de la réservation.',
  '',
  'À bientôt chez {{companyName}}.',
].join('\n');
const SESSION_BOOKING_SUBJECT_EN = 'Your session on {{sessionDate}} is booked';
const SESSION_BOOKING_BODY_EN = [
  'Hello,',
  '',
  'Your session is booked: {{resourceName}}.',
  'On {{sessionWhen}}, for {{sessionPeople}}.',
  '{{#if hasCompanyAddress}}',
  'Address: {{companyAddress}}',
  '{{/if}}',
  '{{sessionRecap}}',
  '',
  'You accepted the terms and conditions of the booking.',
  '',
  'See you soon at {{companyName}}.',
].join('\n');

const VOUCHER_USE_BODY = [
  'Bonjour,',
  '',
  'Votre séance est réservée : {{resourceName}} ({{voucherTitle}}).',
  'Le {{sessionWhen}}{{#if hasSessionPeople}}, pour {{sessionPeople}}{{/if}}.',
  '{{#if hasCompanyAddress}}',
  'Adresse : {{companyAddress}}',
  '{{/if}}',
  'Votre séance comprend :',
  '{{sessionIncluded}}',
  '',
  'Réglé par le bon cadeau n° {{voucherNumber}}.',
  '{{sessionRecap}}',
  '',
  'À bientôt chez {{companyName}}.',
].join('\n');
const VOUCHER_USE_BODY_EN = [
  'Hello,',
  '',
  'Your session is booked: {{resourceName}} ({{voucherTitle}}).',
  'On {{sessionWhen}}{{#if hasSessionPeople}}, for {{sessionPeople}}{{/if}}.',
  '{{#if hasCompanyAddress}}',
  'Address: {{companyAddress}}',
  '{{/if}}',
  'Your session includes:',
  '{{sessionIncluded}}',
  '',
  'Paid with gift voucher no. {{voucherNumber}}.',
  '{{sessionRecap}}',
  '',
  'See you soon at {{companyName}}.',
].join('\n');

const { DEFAULT_TEMPLATES } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');

const PREVIOUS = Object.freeze({
  session_booking_confirmation: Object.freeze({
    subject: SESSION_BOOKING_SUBJECT, body: SESSION_BOOKING_BODY, subjectEn: SESSION_BOOKING_SUBJECT_EN, bodyEn: SESSION_BOOKING_BODY_EN,
  }),
  voucher_use_confirmation: Object.freeze({
    subject: SESSION_BOOKING_SUBJECT, body: VOUCHER_USE_BODY, subjectEn: SESSION_BOOKING_SUBJECT_EN, bodyEn: VOUCHER_USE_BODY_EN,
  }),
});

const FIELDS = ['subject', 'body', 'subjectEn', 'bodyEn'];

function runSessionConfirmationWarmTextMigration(db) {
  let rewritten = 0;
  for (const [stableKey, previous] of Object.entries(PREVIOUS)) {
    const row = db.prepare('SELECT id, subject, body, subjectEn, bodyEn FROM email_templates WHERE stableKey = ?').get(stableKey);
    const target = DEFAULT_TEMPLATES.find((template) => template.stableKey === stableKey);
    if (!row || !target) continue;
    if (!FIELDS.every((field) => String(row[field] || '') === previous[field])) continue;
    db.prepare("UPDATE email_templates SET subject = ?, body = ?, subjectEn = ?, bodyEn = ?, updatedAt = datetime('now') WHERE id = ?")
      .run(target.subject, target.body, target.subjectEn, target.bodyEn, row.id);
    rewritten += 1;
  }
  return rewritten;
}

module.exports = { runSessionConfirmationWarmTextMigration, PREVIOUS };
