/**
 * The contact form's message, pure (specs/site/site-welcome-badges-groups-contact.md rules 21, 28, 30):
 * `validate` normalises and judges the body, `buildEmail` writes the e-mail the operator receives.
 * Nothing here reads the database or the clock — both are injected — so every bound is unit-tested.
 */

const {
  nameOf, emailOf, phoneOf, isValidGuestEmail, NAME_CHARACTERS, isValidIsoDate, daysBetween, cleanFreeText,
} = require('./publicInputValidation');

const SUBJECTS = Object.freeze(['question', 'group', 'estate']);
const NAME_MAX = 80;
const EMAIL_MAX = 254;
const MESSAGE_MIN = 2;
const MESSAGE_MAX = 2000;
const GUESTS_MAX = 99;
// 8–20 characters among digits, spaces and + ( ) . - (rule 21): no line break can reach the e-mail.
const PHONE = /^[0-9 +().-]{8,20}$/;

const SUBJECT_LABEL = Object.freeze({
  fr: { question: 'Une question', group: 'Séjour à plusieurs', estate: 'Tout le domaine' },
  en: { question: 'A question', group: 'A stay for several', estate: 'The whole estate' },
});

const normalisedEmail = (email) => String(email || '').trim().toLowerCase();

/**
 * → `{ ok: true, value }` or `{ ok: false, errors: [{ field, issue, reason }] }`. `reason` picks the visitor-facing
 * sentence (`contactErrors` in publicLabels). `arrival`, `departure` and `guests` are only read when the subject is
 * not `question` (rule 21): a visitor who filled them then went back to « Une question » never sends them.
 */
function validate(body, { todayIso } = {}) {
  const raw = body && typeof body === 'object' ? body : {};
  const errors = [];
  const refuse = (field, issue, reason = field) => errors.push({ field, issue, reason });

  const subject = typeof raw.subject === 'string' ? raw.subject : '';
  if (!SUBJECTS.includes(subject)) refuse('subject', `must be one of ${SUBJECTS.join(', ')}`);

  const firstName = nameOf(raw.firstName);
  const lastName = nameOf(raw.lastName);
  [['firstName', firstName], ['lastName', lastName]].forEach(([field, name]) => {
    if (!name) refuse(field, 'required');
    else if (name.length > NAME_MAX) refuse(field, `must be at most ${NAME_MAX} characters`, 'tooLong');
    else if (!NAME_CHARACTERS.test(name)) refuse(field, 'must hold only letters, marks, spaces, hyphens, apostrophes and dots', 'nameInvalid');
  });

  const email = emailOf(raw.email);
  if (email.length > EMAIL_MAX) refuse('email', `must be at most ${EMAIL_MAX} characters`, 'email');
  else if (!isValidGuestEmail(email)) refuse('email', email ? 'must be a valid email' : 'required');

  const phone = phoneOf(raw.phone);
  if (phone && !PHONE.test(phone)) refuse('phone', 'must be a valid phone number');

  const message = cleanFreeText(raw.message).trim();
  if (message.length < MESSAGE_MIN) refuse('message', 'required');
  else if (message.length > MESSAGE_MAX) refuse('message', `must be at most ${MESSAGE_MAX} characters`, 'tooLong');

  let arrival = '';
  let departure = '';
  let guests = null;
  if (subject && subject !== 'question') {
    const dateOf = (v) => (typeof v === 'string' ? v.trim() : '');
    arrival = dateOf(raw.arrival);
    departure = dateOf(raw.departure);
    if (arrival && !isValidIsoDate(arrival)) refuse('arrival', 'must be a YYYY-MM-DD date', 'dateInvalid');
    else if (arrival && todayIso && arrival < todayIso) refuse('arrival', 'must not be in the past', 'arrivalPast');
    if (departure && !isValidIsoDate(departure)) refuse('departure', 'must be a YYYY-MM-DD date', 'dateInvalid');
    else if (departure && arrival && isValidIsoDate(arrival) && daysBetween(arrival, departure) < 1) {
      refuse('departure', 'must be after the arrival', 'departureBeforeArrival');
    } else if (departure && !arrival && todayIso && departure < todayIso) refuse('departure', 'must not be in the past', 'arrivalPast');
    if (raw.guests !== undefined && raw.guests !== null && raw.guests !== '') {
      const n = typeof raw.guests === 'number' || (typeof raw.guests === 'string' && /^\d{1,3}$/.test(raw.guests.trim()))
        ? Number(raw.guests) : NaN;
      if (!Number.isInteger(n) || n < 1 || n > GUESTS_MAX) refuse('guests', `must be a whole number from 1 to ${GUESTS_MAX}`);
      else guests = n;
    }
  }

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: { subject, firstName, lastName, email, phone, message, arrival, departure, guests },
  };
}

// « 30/11/2026 14:05 », Europe/Paris — the clock the operator lives by.
const PARIS = new Intl.DateTimeFormat('fr-FR', {
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris',
});
const parisLabel = (date) => PARIS.format(date).replace(',', '');

const frDay = (iso) => iso.split('-').reverse().slice(0, 2).join('/');
const oneLine = (value) => String(value).replace(/\s+/g, ' ').trim();

/**
 * The operator's e-mail (rule 30). `receivedAtLabel` is the date and time as the operator reads them
 * (Europe/Paris), formatted by the caller. Subject: « Site — {choice} — {Prénom Nom}{, N pers.}{, du JJ/MM au JJ/MM} ».
 */
function buildEmail(value, { lang = 'fr', receivedAtLabel = '' } = {}) {
  const choice = SUBJECT_LABEL.fr[value.subject];
  const dates = value.arrival && value.departure ? `, du ${frDay(value.arrival)} au ${frDay(value.departure)}` : '';
  const people = value.guests ? `, ${value.guests} pers.` : '';
  const subject = oneLine(`Site — ${choice} — ${value.firstName} ${value.lastName}${people}${dates}`);
  const arrivalLine = value.arrival ? value.arrival.split('-').reverse().join('/') : 'non précisée';
  const departureLine = value.departure ? value.departure.split('-').reverse().join('/') : 'non précisé';
  const text = [
    `Objet : ${choice}`,
    `Nom : ${value.firstName} ${value.lastName}`,
    `E-mail : ${value.email}`,
    `Téléphone : ${value.phone || 'non précisé'}`,
    ...(value.subject !== 'question' ? [
      `Arrivée : ${arrivalLine}`,
      `Départ : ${departureLine}`,
      `Nombre de personnes : ${value.guests || 'non précisé'}`,
    ] : []),
    `Langue : ${lang === 'en' ? 'anglais' : 'français'}`,
    `Reçu le : ${receivedAtLabel}`,
    '',
    'Message :',
    value.message,
  ].join('\n');
  return { subject, text, replyTo: value.email };
}

module.exports = { SUBJECTS, SUBJECT_LABEL, NAME_MAX, MESSAGE_MAX, GUESTS_MAX, normalisedEmail, validate, buildEmail, parisLabel };
