/**
 * The words and codes of « Envoyer par e-mail » (specs/guest-app/guest-app-link-email.md rules 3-6), one set for the stay route and the bath route so the same refusal answers the same code:
 *
 *   409 NO_EMAIL · TEMPLATE_DISABLED · ENGLISH_MISSING · LINK_REFUSED      502 SEND_FAILED
 *
 *   answers.noEmail / templateDisabled / englishMissing  → `{ error, code }`
 *   sendFailed(notConfigured)                            → the 502 body
 *   shareTextOf(kind, appName)                           → the native « Partager » text of a link, built from the establishment name (the read's `shareText`, rule 4.2)
 *   isTransportFailure(error)                            → whether a thrown error is the mail transport's (nodemailer's `code` / `responseCode`, or « not configured »), not a programming error
 */

const answers = Object.freeze({
  noEmail: { error: 'Ce client n’a pas d’adresse e-mail.', code: 'NO_EMAIL' },
  templateDisabled: { error: 'Le modèle « Lien de l’application » est désactivé.', code: 'TEMPLATE_DISABLED' },
  englishMissing: { error: 'La version anglaise du modèle « Lien de l’application » est manquante.', code: 'ENGLISH_MISSING' },
});

const sendFailed = (notConfigured) => ({
  error: `L’e-mail n’a pas pu partir : ${notConfigured ? 'le serveur d’e-mails n’est pas configuré.' : 'le serveur d’e-mails a refusé le message.'}`,
  code: 'SEND_FAILED',
});

const TRANSPORT_CODES = new Set([
  'EMAIL_NOT_CONFIGURED', 'EAUTH', 'ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS', 'ENOTFOUND', 'ECONNREFUSED', 'ECONNRESET', 'EENVELOPE', 'EMESSAGE', 'ETLS', 'EPROTOCOL', 'ESTREAM', 'EREQUIRETLS',
]);

const isTransportFailure = (error) => Boolean(error) && (TRANSPORT_CODES.has(error.code) || Number.isInteger(error.responseCode));

// The settings' own default (settings.js `appName`), as sessionController keeps it.
const DEFAULT_APP_NAME = 'Domaine Solio';

const shareTextOf = (kind, appName) => {
  const name = String((typeof appName === 'function' ? appName() : appName) || '').trim() || DEFAULT_APP_NAME;
  return kind === 'bath' ? `Ma séance de bain nordique au ${name}.` : `Notre séjour au ${name} : petit déjeuner, bain, portail…`;
};

module.exports = {
  answers, sendFailed, isTransportFailure, shareTextOf,
};
