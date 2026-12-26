/**
 * Settings validation — pure functions, unit-testable.
 *
 * Each validator returns null when the value is valid (including empty), or a
 * French error string when invalid. The controller decides separately whether
 * an empty value is acceptable for a given field.
 */

const { isValidEmailAddress, MAX_EMAIL_LENGTH } = require('../../../shared/emailAddress');
const geoPosition = require('./geoPosition');

const MAX_DISPLAY_NAME_LENGTH = 120;

const TVA_REGEX = /^[A-Z]{2}\d+$/;
const BIC_REGEX = /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/;
// An RFC 5322 header value is one unfolded line: a C0 control character or DEL smuggled into a
// display name or an address closes the header and opens whatever follows it (`Bcc:`,
// `Content-Type:`…). nodemailer ≥ 9.0.5 scrubs these itself, but the settings boundary is where
// such a value should be REFUSED rather than silently rewritten — and refusing here keeps the
// guarantee if the mail library ever loosens up again. Non-ASCII (C1 and above) is safe: it goes
// out RFC 2047-encoded, never raw.
const HEADER_CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F]/;

function trimOrEmpty(value) {
  return String(value == null ? '' : value).trim();
}

function stripWhitespace(value) {
  return String(value == null ? '' : value).replace(/\s+/g, '');
}

// Surrounding whitespace is trimmed first — a value pasted from a mail client often carries a
// trailing newline, and the controller stores the trimmed string (see TRIMMED_TEXT_COLUMNS), so
// only an INTERIOR control character is a genuine injection attempt.
function validateHeaderSafeText(value) {
  const v = trimOrEmpty(value);
  if (v === '') return null;
  if (HEADER_CONTROL_CHARS_REGEX.test(v)) {
    return 'Caractère interdit (retour à la ligne ou caractère de contrôle).';
  }
  return null;
}

// A display name that ends up in a From header (`smtpFromName`, `companyName`): header-safe and short.
function validateDisplayName(value) {
  const v = trimOrEmpty(value);
  if (v.length > MAX_DISPLAY_NAME_LENGTH) return `Au plus ${MAX_DISPLAY_NAME_LENGTH} caractères.`;
  return validateHeaderSafeText(v);
}

function validateEmail(value) {
  const v = trimOrEmpty(value);
  if (v === '') return null;
  // Length first: nothing scans a string longer than an address can be.
  if (v.length > MAX_EMAIL_LENGTH) return 'E-mail invalide.';
  // Runs before the pattern check so a control character gets its own actionable message instead
  // of a generic « E-mail invalide. » — `\s` in EMAIL_REGEX already rejects CR/LF, but NUL and DEL
  // slip through it.
  const headerError = validateHeaderSafeText(v);
  if (headerError) return headerError;
  if (!isValidEmailAddress(v)) return 'E-mail invalide.';
  return null;
}

function validateSiret(value) {
  const v = stripWhitespace(value);
  if (v === '') return null;
  if (!/^\d{14}$/.test(v)) return 'Le SIRET doit contenir 14 chiffres.';
  return null;
}

function validateTvaIntracom(value) {
  const v = stripWhitespace(value).toUpperCase();
  if (v === '') return null;
  if (!TVA_REGEX.test(v)) return 'Format TVA invalide (ex : FR12345678901).';
  return null;
}

// IBAN mod-97 check (per ISO 13616).
/** specs/emails/session-confirmation-warm-and-calendar.md rule 13 — empty is allowed; else « lat, lng » or a Google Maps link carrying it. */
function validateHousePosition(value) {
  return geoPosition.normalise(value) === null ? geoPosition.POSITION_MESSAGE : null;
}

const MAX_GUEST_CONTACTS = 20;
const CONTACT_LIMITS = Object.freeze({
  name: 80, role: 80, phone: 30, whatsapp: 30, email: 120,
});
const PHONE_CHARS = /^[0-9\s+.\-()/]+$/;
const PLACE_ID_REGEX = /^[A-Za-z0-9_-]{10,200}$/;

/** Rule 2 — a number the guest's « Appeler » / WhatsApp can dial: digits, spaces and `+ . - ( ) /` only, 2 to 15 digits (E.164; « 15 », « 112 » kept). */
function isPhoneNumber(value) {
  const digits = value.replace(/\D/g, '').length;
  return PHONE_CHARS.test(value) && digits >= 2 && digits <= 15;
}

/**
 * specs/settings/settings-rationalization.md rule 40 — the company phone (devis, mails): the guest contacts' judgement, 30
 * characters at most. A value equal to the stored one is exempt, so a number saved before the guard never blocks a save.
 */
function validateCompanyPhone(value, stored) {
  const v = trimOrEmpty(value);
  if (v === '' || v === trimOrEmpty(stored)) return null;
  if (v.length > CONTACT_LIMITS.phone) return `Au plus ${CONTACT_LIMITS.phone} caractères.`;
  return isPhoneNumber(v) ? null : 'Un numéro de téléphone est attendu.';
}

/**
 * specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 2 — the contacts the guest app shows: 0 to 20 rows
 * `{ name, role, phone, whatsapp, email }`, name required. → `{ contacts, errors }`: the cleaned list (trimmed, empty fields as '')
 * and one message per refused field, keyed `guestContacts.<index>.<field>` on the SUBMITTED index (`guestContacts` for the list).
 */
function validateGuestContacts(input) {
  const errors = {};
  if (!Array.isArray(input)) return { contacts: [], errors: { guestContacts: 'Liste invalide.' } };
  if (input.length > MAX_GUEST_CONTACTS) errors.guestContacts = `${MAX_GUEST_CONTACTS} contacts au plus.`;
  const contacts = input.map((row, index) => {
    const source = row && typeof row === 'object' && !Array.isArray(row) ? row : {};
    const clean = {};
    Object.keys(CONTACT_LIMITS).forEach((field) => {
      const raw = source[field];
      if (raw != null && typeof raw !== 'string') { errors[`guestContacts.${index}.${field}`] = 'Texte attendu.'; clean[field] = ''; return; }
      const value = trimOrEmpty(raw);
      clean[field] = value;
      if (value.length > CONTACT_LIMITS[field]) errors[`guestContacts.${index}.${field}`] = `Au plus ${CONTACT_LIMITS[field]} caractères.`;
      else if ((field === 'phone' || field === 'whatsapp') && value && !isPhoneNumber(value)) errors[`guestContacts.${index}.${field}`] = 'Un numéro de téléphone est attendu.';
    });
    if (!clean.name && !errors[`guestContacts.${index}.name`]) errors[`guestContacts.${index}.name`] = 'Le nom est obligatoire.';
    if (clean.email && !errors[`guestContacts.${index}.email`]) {
      const mail = validateEmail(clean.email);
      if (mail) errors[`guestContacts.${index}.email`] = mail;
    }
    return clean;
  });
  return { contacts, errors };
}

/** Rule 7 — the destination's name, as Google Maps spells it: ≤ 120, one line. → an error message or null. */
function validateArrivalName(value) {
  const v = trimOrEmpty(value);
  if (v.length > MAX_DISPLAY_NAME_LENGTH) return `Au plus ${MAX_DISPLAY_NAME_LENGTH} caractères.`;
  return validateHeaderSafeText(v);
}

/** Rule 7 — the optional Google place id of the destination. → an error message or null. */
function validateGooglePlaceId(value) {
  const v = trimOrEmpty(value);
  if (v === '') return null;
  return PLACE_ID_REGEX.test(v) ? null : 'Identifiant Google invalide (lettres, chiffres, - et _, 10 caractères au moins).';
}

function validateIban(value) {
  const v = stripWhitespace(value).toUpperCase();
  if (v === '') return null;
  if (v.length < 15 || v.length > 34) return 'IBAN invalide.';
  // Rearrange: move first 4 chars to the end.
  const rearranged = v.slice(4) + v.slice(0, 4);
  // Convert letters to numbers (A=10, B=11, ..., Z=35).
  let numeric = '';
  for (let i = 0; i < rearranged.length; i += 1) {
    const ch = rearranged[i];
    if (/[A-Z]/.test(ch)) numeric += String(ch.charCodeAt(0) - 55);
    else if (/\d/.test(ch)) numeric += ch;
    else return 'IBAN invalide.';
  }
  // Compute mod 97 using chunked big-int math (BigInt would also work).
  let remainder = 0;
  for (let i = 0; i < numeric.length; i += 7) {
    const chunk = String(remainder) + numeric.slice(i, i + 7);
    remainder = Number(chunk) % 97;
  }
  if (remainder !== 1) return 'IBAN invalide.';
  return null;
}

function validateBic(value) {
  const v = stripWhitespace(value).toUpperCase();
  if (v === '') return null;
  if (!BIC_REGEX.test(v)) return 'BIC invalide (8 ou 11 caractères).';
  return null;
}

function validateQuoteValidityDays(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  if (!Number.isInteger(n)) return 'Doit être un entier entre 1 et 365.';
  if (n < 1 || n > 365) return 'Doit être un entier entre 1 et 365.';
  return null;
}

// How far ahead the public may book a lodging, in whole months (specs/gift-vouchers/gift-voucher-campaigns.md rule 51).
// Empty/absent is accepted: the controller then leaves the stored value alone.
const BOOKING_HORIZON_REFUSAL = 'Doit être un nombre entier de mois entre 1 et 36.';
function validateBookingHorizonMonths(value) {
  if (value == null || value === '') return null;
  const n = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= 36 ? null : BOOKING_HORIZON_REFUSAL;
}

function validateVatRate(value) {
  if (value == null || value === '') return null;
  const n = require('./vatRegime').parseRate(value);
  if (!Number.isFinite(n)) return 'Doit être un nombre entre 0 et 100.';
  if (n < 0 || n > 100) return 'Doit être un nombre entre 0 et 100.';
  return null;
}

// Accounting closing month (specs/accounting/fiscal-year-and-nights-sold.md §3.1). 1 = January … 12 = December
// (calendar year). Empty/absent is accepted: the controller's per-field « absent → preserve »
// semantics then leave the stored value alone.
function validateFiscalYearEndMonth(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  if (!Number.isInteger(n)) return 'Doit être un mois entre 1 (janvier) et 12 (décembre).';
  if (n < 1 || n > 12) return 'Doit être un mois entre 1 (janvier) et 12 (décembre).';
  return null;
}

// SMTP validators (specs/hosting/admin-account-management.md M3).
/**
 * The SMTP port is not asked for any more: it IS the security mode, said twice
 * (specs/settings/settings-one-save-and-automatic-webhook.md §3 rule 5).
 */
const SMTP_PORT_STARTTLS = 587;
const SMTP_PORT_IMPLICIT_TLS = 465;
function smtpPortForSecure(secure) {
  const implicit = secure === true || secure === 1 || secure === '1' || String(secure).toLowerCase() === 'true';
  return implicit ? SMTP_PORT_IMPLICIT_TLS : SMTP_PORT_STARTTLS;
}

function validatePublicUrl(value) {
  if (value == null || value === '') return null;
  try {
    const u = new URL(String(value));
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'Doit commencer par http:// ou https://.';
    return null;
  } catch (_) {
    return 'URL invalide.';
  }
}

// Pool season bound, « MM-DD » (specs/emails/guest-email-sequence.md §5). Empty keeps the default.
function validateMonthDay(value) {
  if (value == null || value === '') return null;
  const match = String(value).match(/^(\d{2})-(\d{2})$/);
  if (!match) return 'Format attendu : MM-JJ (ex. 06-15).';
  const month = Number(match[1]);
  const day = Number(match[2]);
  if (month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(2024, month, 0)).getUTCDate()) return 'Date invalide.';
  return null;
}

module.exports = {
  validateEmail,
  validateHeaderSafeText,
  validateDisplayName,
  validateSiret,
  validateTvaIntracom,
  validateIban,
  validateHousePosition,
  validateGuestContacts,
  validateCompanyPhone,
  validateArrivalName,
  validateGooglePlaceId,
  MAX_GUEST_CONTACTS,
  validateBic,
  validateQuoteValidityDays,
  validateBookingHorizonMonths,
  validateVatRate,
  validateFiscalYearEndMonth,
  smtpPortForSecure,
  validatePublicUrl,
  validateMonthDay,
  // exported for tests
  __test: { trimOrEmpty, stripWhitespace },
};
