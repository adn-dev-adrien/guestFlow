/**
 * Boot migration of the « jusqu'au » wording (specs/payments/deposit-blocks-the-dates.md rules 28-29): the stored e-mail templates still
 * holding a shipped fragment verbatim get its new wording (« jusqu'au » / « due by » for a payment date, one sentence about the dates not
 * being held). An operator's own edit is left alone; its template is reported in `edited` so the owner can change it by hand. Idempotent.
 */
const { QUOTE_SCHEDULE_OLD, QUOTE_SCHEDULE_PREVIOUS, QUOTE_SCHEDULE_NEW, PAYMENT_STABLE_KEYS, INSTALLMENT_NOTICE_KEYS } = require('../domains/emails/utils/defaultEmailTemplatesRegistry');
const { datesNotHeldSentence } = require('../domains/emails/utils/datesNotHeldSentence');

// [old, new] — the old text is the shipped one, verbatim.
const BODY_SWAPS = Object.freeze({
  fr: [
    ['Solde à régler : {{balanceAmount}} (avant le {{balanceDueDate}})', 'Solde à régler : {{balanceAmount}} (jusqu\'au {{balanceDueDate}})'],
    ['{{quoteFullAmount}} avant le {{quoteFullDueDate}}', '{{quoteFullAmount}} jusqu\'au {{quoteFullDueDate}}'],
    [QUOTE_SCHEDULE_OLD.fr, QUOTE_SCHEDULE_NEW.fr],
    [QUOTE_SCHEDULE_PREVIOUS.fr, QUOTE_SCHEDULE_NEW.fr],
    ['à régler d\'ici le {{installmentDueDate}}', 'à régler jusqu\'au {{installmentDueDate}}'],
    ['{{installmentAmount}} arrive le {{installmentDueDate}}.', '{{installmentAmount}} est à régler jusqu\'au {{installmentDueDate}}.'],
    ['{{installmentAmount}}, prévue le {{installmentDueDate}}.', '{{installmentAmount}}, à régler jusqu\'au {{installmentDueDate}}.'],
    ['Important : le règlement de l\'acompte bloque vos dates. Tant qu\'il n\'est pas payé, les dates restent disponibles et peuvent être réservées par un autre client.', datesNotHeldSentence('deposit', 'fr')],
    ['Important : le règlement bloque vos dates. Tant qu\'il n\'est pas payé, les dates restent disponibles et peuvent être réservées par un autre client.', datesNotHeldSentence('stay', 'fr')],
    ['Vos dates ne sont pas encore bloquées : elles le seront {{#if isSinglePayment}}au règlement du séjour{{else}}au règlement de l\'acompte{{/if}}.', '{{datesNotHeldNotice}}'],
  ],
  en: [
    ['Balance to pay: {{balanceAmount}} (before {{balanceDueDate}})', 'Balance to pay: {{balanceAmount}} (due by {{balanceDueDate}})'],
    ['{{quoteFullAmount}} before {{quoteFullDueDate}}', '{{quoteFullAmount}} due by {{quoteFullDueDate}}'],
    [QUOTE_SCHEDULE_OLD.en, QUOTE_SCHEDULE_NEW.en],
    [QUOTE_SCHEDULE_PREVIOUS.en, QUOTE_SCHEDULE_NEW.en],
    ['{{installmentAmount}} is due on {{installmentDueDate}}.', '{{installmentAmount}} is due by {{installmentDueDate}}.'],
    ['{{installmentAmount}}, due on {{installmentDueDate}}.', '{{installmentAmount}}, due by {{installmentDueDate}}.'],
    ['Important: paying the deposit secures your dates. Until it is paid, the dates remain available and may be booked by another guest.', datesNotHeldSentence('deposit', 'en')],
    ['Important: paying secures your dates. Until it is paid, they remain available and may be booked by another guest.', datesNotHeldSentence('stay', 'en')],
    ['Your dates are not held yet: they will be once {{#if isSinglePayment}}the stay is paid{{else}}the deposit is paid{{/if}}.', '{{datesNotHeldNotice}}'],
  ],
});
const SUBJECT_SWAPS = Object.freeze({
  fr: [['Rappel : votre {{installmentLabel}} du {{installmentDueDate}}', 'Rappel : votre {{installmentLabel}} à régler jusqu\'au {{installmentDueDate}}']],
  en: [['Reminder: your {{installmentLabel}} due on {{installmentDueDate}}', 'Reminder: your {{installmentLabel}} due by {{installmentDueDate}}']],
});

const PAYMENT_KEYS = new Set([...PAYMENT_STABLE_KEYS, ...INSTALLMENT_NOTICE_KEYS, 'site_quote']);
// What a template edited by the operator may still say in the old way (a departure « before {{checkOutTime}} » is not a payment date).
const OLD_WORDING = /avant le \{\{|before \{\{(?!check)|bloque vos dates|pas encore bloquées|not held yet|secures your dates|prévue le \{\{|arrive le \{\{/;

const swapAll = (text, swaps) => (typeof text !== 'string' ? text : swaps.reduce((acc, [from, to]) => (acc.includes(from) ? acc.split(from).join(to) : acc), text));

function runPaymentDueUntilWordingMigration(db) {
  const update = db.prepare('UPDATE email_templates SET subject = ?, subjectEn = ?, body = ?, bodyEn = ? WHERE id = ?');
  const updated = [];
  const edited = [];
  db.transaction(() => {
    for (const t of db.prepare('SELECT id, stableKey, subject, subjectEn, body, bodyEn FROM email_templates').all()) {
      const next = {
        subject: swapAll(t.subject, SUBJECT_SWAPS.fr),
        subjectEn: swapAll(t.subjectEn, SUBJECT_SWAPS.en),
        body: swapAll(t.body, BODY_SWAPS.fr),
        bodyEn: swapAll(t.bodyEn, BODY_SWAPS.en),
      };
      if (next.subject !== t.subject || next.subjectEn !== t.subjectEn || next.body !== t.body || next.bodyEn !== t.bodyEn) {
        update.run(next.subject, next.subjectEn, next.body, next.bodyEn, t.id);
        updated.push(t.id);
      }
      if (PAYMENT_KEYS.has(t.stableKey) && [next.subject, next.subjectEn, next.body, next.bodyEn].some((x) => typeof x === 'string' && OLD_WORDING.test(x))) edited.push(t.stableKey);
    }
  })();
  if (edited.length) console.warn(`[migration] gabarits modifiés à la main, encore à l'ancienne formulation (« avant le » / dates bloquées) : ${edited.join(', ')}`);
  return { updated, edited };
}

module.exports = { runPaymentDueUntilWordingMigration };
