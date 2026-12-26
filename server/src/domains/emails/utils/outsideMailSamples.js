/**
 * The facts of the preview of the e-mails of no stay (specs/emails/outside-stay-email-log.md rule 21): there is no stay to read, so the editor shows « Exemple » — a bath on the next
 * Saturday from 18:00 to 20:00 for two, a 120 € voucher. Each entry is what the plugin (or the core, for the link of a visit) would hand the renderer, in the asked language.
 *
 *   sampleFacts(stableKey, lang, { today }) → { vars, flags }
 */

const { emailAmount } = require('../../../shared/emailMoney');
const { todayIso } = require('../../../shared/localDate');
const facts = require('./sessionMailFacts');

const NEXT_SATURDAY_OFFSET = (weekday) => ((6 - weekday + 7) % 7) || 7;

const longDay = (date, lang) => {
  const weekday = new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'fr-FR', { weekday: 'long', timeZone: 'UTC' }).format(date);
  const month = new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'fr-FR', { month: 'long', timeZone: 'UTC' }).format(date);
  return `${weekday} ${date.getUTCDate()} ${month} ${date.getUTCFullYear()}`;
};

const frDate = (date) => `${String(date.getUTCDate()).padStart(2, '0')}/${String(date.getUTCMonth() + 1).padStart(2, '0')}/${date.getUTCFullYear()}`;
const enDate = (date) => {
  const month = new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' }).format(date);
  return `${date.getUTCDate()} ${month} ${date.getUTCFullYear()}`;
};

function sampleFacts(stableKey, lang = 'fr', { today = todayIso() } = {}) {
  const en = lang === 'en';
  const [y, m, d] = today.split('-').map(Number);
  const now = new Date(Date.UTC(y, m - 1, d));
  const saturday = new Date(Date.UTC(y, m - 1, d + NEXT_SATURDAY_OFFSET(now.getUTCDay())));
  const money = (amount) => emailAmount(amount, lang);
  const isoSaturday = `${saturday.getUTCFullYear()}-${String(saturday.getUTCMonth() + 1).padStart(2, '0')}-${String(saturday.getUTCDate()).padStart(2, '0')}`;
  const session = {
    resourceName: en ? 'Nordic bath' : 'Bain nordique',
    resourceNameLower: en ? 'nordic bath' : 'bain nordique',
    clientFirstName: 'Camille',
    sessionDayLabel: facts.dayLabel(isoSaturday, lang),
    sessionDateLong: facts.dateLong(isoSaturday, lang),
    sessionStartLabel: facts.clockLabel('18:00', lang),
    sessionEndLabel: facts.clockLabel('20:00', lang),
    sessionProvided: en ? '2 bathrobes' : '2 peignoirs',
    sessionResourceText: en ? 'All that will be left is to slip into the hot water.' : 'Il ne vous restera qu’à vous glisser dans l’eau chaude.',
    sessionPaid: facts.moneyText(8000, lang),
    cgvVersion: 1,
    sessionDate: en ? enDate(saturday) : frDate(saturday),
    sessionWhen: en ? `${longDay(saturday, 'en')}, from 18:00 to 20:00` : `${longDay(saturday, 'fr')}, de 18:00 à 20:00`,
    sessionPeople: en ? '2 people' : '2 personnes',
    sessionRecap: [`${en ? 'Evening session' : 'Séance du soir'} : ${money(80)}`, en ? `Paid online: ${money(80)}.` : `Payé en ligne : ${money(80)}.`].join('\n'),
    companyAddress: '12 chemin du Domaine, 20100 Sartène',
    companyName: 'Domaine Exemple',
    sessionAppUrl: 'https://sejour.example.com/b/AbCdEfGhIjKlMnOpQrStUv',
  };
  const sessionFlags = {
    hasSessionApp: true,
    hasSessionPaid: true,
    hasCompanyAddress: true,
    hasSessionPeople: true,
    hasClientFirstName: true,
    hasSessionProvided: true,
    hasSessionResourceText: true,
    bringsTowel: true,
    providedBoth: false,
    providedRobesOnly: true,
    providedTowelsOnly: false,
    providedNone: false,
  };
  const voucherTitle = en ? 'Nordic bath for two' : 'Bain nordique pour deux';
  const code = 'ABCD-EFGH-JKLM-3NPC';
  switch (stableKey) {
    case 'session_booking_confirmation':
      return { vars: session, flags: sessionFlags };
    case 'session_cancellation_notice':
      return { vars: session, flags: sessionFlags };
    case 'voucher_use_confirmation':
      return {
        vars: {
          ...session,
          voucherTitle,
          voucherNumber: '2026-014',
          sessionIncluded: en ? '- 1 session of 2 hours\n- Towels' : '- 1 séance de 2 heures\n- Serviettes',
          sessionProvided: en ? '2 bathrobes, 2 towels' : '2 peignoirs, 2 serviettes',
          sessionRecap: en ? 'Nothing else to pay.' : 'Rien d’autre à payer.',
        },
        flags: {
          ...sessionFlags, bringsTowel: false, providedBoth: true, providedRobesOnly: false,
        },
      };
    case 'voucher_receipt':
      return {
        vars: {
          voucherTitle,
          voucherParties: en ? 'For Marie from Paul' : 'Pour Marie de la part de Paul',
          voucherMessage: en ? 'Happy birthday!' : 'Joyeux anniversaire !',
          voucherCode: code,
          voucherIncluded: en ? '- 1 session of 2 hours for 2 people' : '- 1 séance de 2 heures pour 2 personnes',
          voucherValidUntil: en ? enDate(new Date(Date.UTC(y + 1, m - 1, d))) : frDate(new Date(Date.UTC(y + 1, m - 1, d))),
          voucherLink: 'https://exemple.fr/bon-cadeau',
          voucherRecap: [
            en ? `Date: ${enDate(now)} · Voucher no. 2026-014` : `Date : ${frDate(now)} · Bon n° 2026-014`,
            en ? `- 1 × ${voucherTitle} · ${money(120)} incl. VAT each · VAT 20% · ${money(120)}` : `- 1 × ${voucherTitle} · ${money(120)} TTC l’unité · TVA 20 % · ${money(120)}`,
            en ? `Total paid incl. VAT: ${money(120)}` : `Total payé TTC : ${money(120)}`,
          ].join('\n'),
        },
        flags: {
          hasVoucherParties: true, hasVoucherMessage: true, hasVoucherLink: true, hasVoucherRecap: true,
        },
      };
    case 'voucher_payment_request':
      return { vars: { voucherLabel: voucherTitle }, flags: {} };
    case 'session_payment_request':
      return { vars: session, flags: sessionFlags };
    case 'voucher_payment_link':
      return {
        vars: { voucherLabel: voucherTitle, paymentLink: 'https://paiement.exemple.fr/lien', termsLink: 'https://exemple.fr/conditions-generales' },
        flags: { hasTermsLink: true },
      };
    case 'visit_payment_request':
      return {
        vars: {
          clientFirstName: 'Marie', paymentLink: 'https://paiement.exemple.fr/lien', paymentAmount: money(45), paymentLinkValidUntil: en ? `${longDay(saturday, 'en')} 14:30` : `${longDay(saturday, 'fr')} à 14:30`,
        },
        flags: { hasPaymentLink: true, hasPaymentLinkValidUntil: true },
      };
    case 'outside_invoice':
    case 'stay_invoice':
      return {
        vars: {
          clientFirstName: 'Marie', invoiceNumber: 'F-2026-0231', saleLabel: en ? 'Nordic bath session on 12/12' : 'Séance de bain nordique du 12/12', invoiceAmount: money(64),
        },
        flags: {},
      };
    default:
      return { vars: {}, flags: {} };
  }
}

module.exports = { sampleFacts };
