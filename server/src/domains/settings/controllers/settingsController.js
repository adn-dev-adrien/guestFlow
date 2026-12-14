/**
 * Settings controller — orchestrates GET / PUT / logo upload / logo delete
 * for `/api/settings`.
 *
 * Owns:
 *  - Response shaping (delegated to utils/settingsResponse).
 *  - Input validation (delegated to utils/settingsValidation).
 *  - 3-way masked-secret semantics (absent → preserve, "" → clear, non-empty → store).
 *  - Per-group, per-field "absent → preserve" semantics for `company` and `quote`.
 *  - Logo file lifecycle (the file itself; multer writes/owns the bytes).
 *
 * Google Calendar moved to its own controller/endpoints with the OAuth rework
 * (specs/settings/google-calendar-oauth-rework.md) — no `googleCalendar` group here anymore.
 */

const path = require('path');
const fs = require('fs');

const db = require('../../../database');
const settingsModel = require('../models/settingsModel');
const vatRegimeModel = require('../../finance/models/vatRegimeModel');
const vatRegime = require('../../finance/utils/vatRegime');
const vatFranchise = require('../../finance/utils/vatFranchise');
const { todayIso } = require('../../../shared/localDate');
const { shapeResponse } = require('../utils/settingsResponse');
const validation = require('../utils/settingsValidation');
const geoPosition = require('../../catalogue/utils/geoPosition');
const { validateSocialLinks, validateSocialUrl, networkOf, instagramUrlOf, mergeLegacyInstagram, parseSocialLinks } = require('../../emails/utils/socialLinks');
const { validateRevenueGoals, mergeRevenueGoals } = require('../../finance/utils/revenueGoals');
const { uploadsDir, LOGO_FORMAT_REFUSAL } = require('../../../middleware/multerLogoUpload');
const { ALLOWED } = require('../utils/uploadSafety');
const { printableLogo } = require('../../catalogue/utils/logoImage');
const { EMAIL_COLUMNS, validateEmailColor } = require('../../emails/utils/emailColors');
const { createEmailService } = require('../../emails/utils/emailService');
const { resolveEmailIdentity } = require('../../emails/utils/emailIdentity');
const { createSmtpDetector, detectionMessage } = require('../../emails/utils/smtpPresets');

// specs/settings/settings-rationalization.md rule 28 — DNS from the server; replaced by a stub in the suites.
let smtpDetector = createSmtpDetector();

// Maps wrapped payload paths to DB column names + validators.
const COMPANY_FIELDS = [
  { input: 'name', column: 'companyName', validator: validation.validateDisplayName },
  { input: 'address', column: 'companyAddress' },
  // specs/emails/session-confirmation-warm-and-calendar.md rule 13 — « lat, lng » or a Google Maps link, stored as « lat, lng ».
  { input: 'position', column: 'companyPosition', validator: validation.validateHousePosition },
  // specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 7 — the destination the guest app opens (its position is `companyPosition`).
  { input: 'arrivalName', column: 'arrivalName', validator: validation.validateArrivalName },
  { input: 'googlePlaceId', column: 'arrivalGooglePlaceId', validator: validation.validateGooglePlaceId },
  { input: 'email', column: 'companyEmail', validator: validation.validateEmail },
  { input: 'phone', column: 'companyPhone' },
  { input: 'siret', column: 'companySiret', validator: validation.validateSiret },
  { input: 'tva', column: 'companyTva', validator: validation.validateTvaIntracom },
  { input: 'iban', column: 'companyIban', validator: validation.validateIban },
  { input: 'bic', column: 'companyBic', validator: validation.validateBic },
  { input: 'bankName', column: 'companyBankName' },
  // Domain gate/access code shown on the arrival SAS (specs/sas/arrival-departure-sas.md §3.5).
  { input: 'portalCode', column: 'portalCode' },
];

const QUOTE_FIELDS = [
  { input: 'footerText', column: 'quoteFooterText' },
  // English-language footer for the bilingual devis PDF (specs/devis/devis-english-language.md §3 rule 11).
  { input: 'footerTextEn', column: 'quoteFooterTextEn' },
  { input: 'validityDays', column: 'quoteValidityDays', validator: validation.validateQuoteValidityDays },
];

// VAT (specs/accounting/single-vat-rate.md §4.1, specs/accounting/vat-optional-mode.md rules 3 and 9). The rate and the legal
// mention edit the period in force, never a settings column. The commission and cancellation-indemnity
// rates are edited on Plan comptable, next to the accounts that use them
// (specs/settings/settings-rationalization.md rule 14).
function readVatGroup(vat, errors) {
  const change = {};
  if (!vat) return change;
  // The page sends its whole group back: a value that says nothing new (no mention, a rate of 0 under
  // « Sans TVA ») is not a change.
  if (Object.prototype.hasOwnProperty.call(vat, 'rate')) {
    // Rule 33 — a blank or null rate is refused, never turned into 10 % behind the operator's back.
    const blank = vat.rate == null || String(vat.rate).trim() === '';
    const current = vatRegimeModel.inForce(db);
    if (blank && current && current.regime === vatRegime.REGIMES.NOT_SUBJECT) {
      // « Sans TVA »: there is no rate to edit, the page's echo of a blank one says nothing.
    } else {
      const err = blank ? 'Taux requis.' : validation.validateVatRate(vat.rate);
      if (err) errors.vatRate = err;
      else change.rate = vatRegime.parseRate(vat.rate);
    }
  }
  // Rule 36 — the franchise threshold the operator types; the same value sent back says nothing new.
  if (Object.prototype.hasOwnProperty.call(vat, 'franchiseThreshold')) {
    const parsed = vatFranchise.parseThreshold(vat.franchiseThreshold);
    if (!parsed.ok) errors.vatFranchiseThreshold = parsed.error;
    else change.franchiseThreshold = parsed.value;
  }
  const mention = vat.legalMention;
  if (mention != null && mention !== '') {
    if (vatRegime.isMentionKey(mention)) change.legalMention = mention;
    else errors.legalMention = 'Mention inconnue.';
  }
  return change;
}

const VAT_REFUSALS = Object.freeze({
  rate: { field: 'vatRate', message: 'Sans TVA : pas de taux à modifier.' },
  legalMention: { field: 'legalMention', message: 'Assujetti à la TVA : pas de mention légale.' },
});

// SMTP group (specs/hosting/admin-account-management.md). `password` is handled separately (3-way mask
// semantics). `username`, `fromEmail` and `fromName` are overrides: '' means « derived from
// Établissement » (specs/settings/settings-rationalization.md rule 12). `publicUrl` is shown on the Système
// page but stays in this group of the API.
const SMTP_FIELDS = [
  { input: 'host', column: 'smtpHost' },
  // No `port` entry on purpose: it follows `secure` (specs/settings/settings-rationalization.md rule 11).
  { input: 'secure', column: 'smtpSecure' },
  { input: 'username', column: 'smtpUsername' },
  { input: 'fromEmail', column: 'smtpFromEmail', validator: validation.validateEmail },
  { input: 'fromName', column: 'smtpFromName', validator: validation.validateDisplayName },
  { input: 'publicUrl', column: 'publicUrl', validator: validation.validatePublicUrl },
  // specs/emails/guest-email-branding.md rules 5–6 — `#RRGGBB` or empty (Maison's colour); contrast judged here.
  ...EMAIL_COLUMNS.map((column) => ({ input: column, column, validator: (value) => validateEmailColor(column, value) })),
];

// Booking-notifications group (specs/site/site-booking-notifications.md §4.3). `enabled` is a Switch
// (BOOL int); `recipientEmail` is optional (validateEmail accepts empty → falls back to the SMTP
// sender at send time). The email link reuses the SMTP group's `publicUrl`.
const NOTIFICATIONS_FIELDS = [
  { input: 'enabled', column: 'notificationsEnabled' },
  { input: 'icalReservationEnabled', column: 'notifyIcalReservationEnabled' },
  { input: 'recipientEmail', column: 'notificationRecipientEmail', validator: validation.validateEmail },
];

// Guest email sequence copy (specs/emails/guest-email-sequence.md §6.2). Whether an email leaves on its own
// is decided per template (specs/settings/settings-rationalization.md rule 17b), not here.
const EMAILS_FIELDS = [
  { input: 'googleReviewUrl', column: 'googleReviewUrl', validator: validation.validatePublicUrl },
];
// The pool season moved to the property that has the pool (specs/emails/guest-email-texts-made-simple.md rule 34).

// Accounting group — the closing month driving every annual window of the Suivi financier
// (specs/accounting/fiscal-year-and-nights-sold.md §4.1).
const ACCOUNTING_FIELDS = [
  { input: 'fiscalYearEndMonth', column: 'fiscalYearEndMonth', validator: validation.validateFiscalYearEndMonth },
];

// Booking group — how far ahead the public may book a lodging (specs/gift-vouchers/gift-voucher-campaigns.md rule 51).
const BOOKING_FIELDS = [
  { input: 'horizonMonths', column: 'bookingHorizonMonths', validator: validation.validateBookingHorizonMonths },
];

// Direct-stay payment policy group (specs/payments/quote-full-or-installments.md rules 1-2): two Switches, stored 0/1.
const DIRECT_PAYMENT_FIELDS = [
  { input: 'depositEnabled', column: 'directDepositEnabled' },
  { input: 'quoteInstallmentsEnabled', column: 'quoteInstallmentsEnabled' },
];

// Boolean-shaped columns stored as INTEGER 0/1 in SQLite. Listed once so applyGroup can
// coerce them consistently — any new BOOL column should go in here.
const BOOLEAN_INT_COLUMNS = new Set(['smtpSecure', 'notificationsEnabled', 'notifyIcalReservationEnabled', 'directDepositEnabled', 'quoteInstallmentsEnabled']);

// Everything else in the groups is text: a wrong type is refused, it used to land as « [object Object] »
// (specs/hosting/hosting-h2-account-security.md rule 68, reading of 2026-11-05).
const NOT_TEXT_COLUMNS = new Set([...BOOLEAN_INT_COLUMNS, 'quoteValidityDays', 'fiscalYearEndMonth', 'bookingHorizonMonths']);

// Columns whose value ends up VERBATIM inside an email header — `From: "<name>" <address>` and
// `To: <address>` (specs/hosting/admin-account-management.md §3.4 rule 16b). `validateHeaderSafeText`
// rejects an interior control character above; the trim here removes the surrounding whitespace it
// deliberately tolerates, so a value pasted with a trailing newline can never reach the header.
const TRIMMED_TEXT_COLUMNS = new Set([
  'smtpFromName', 'smtpFromEmail', 'notificationRecipientEmail',
  ...EMAIL_COLUMNS,
  'googleReviewUrl',
]);

/** Rule 2 — the guest contacts list, validated per row; each refusal keyed `guestContacts.<index>.<field>`. */
function applyGuestContacts(company, payload, errors) {
  if (!company || !Object.prototype.hasOwnProperty.call(company, 'guestContacts')) return;
  const { contacts, errors: contactErrors } = validation.validateGuestContacts(company.guestContacts);
  Object.assign(errors, contactErrors);
  payload.guestContactsJson = JSON.stringify(contacts);
}

/**
 * Social links (specs/settings/settings-input-guards.md rules 35-43). The list is validated per entry and
 * `instagramUrl` is kept equal to its Instagram entry for a rollback; an older client sending only
 * `instagramUrl` replaces that entry and keeps the others.
 */
function applySocialLinks(emails, payload, errors) {
  if (!emails) return;
  const has = (key) => Object.prototype.hasOwnProperty.call(emails, key);
  if (has('socialLinks')) {
    const { links, errors: linkErrors } = validateSocialLinks(emails.socialLinks);
    Object.assign(errors, linkErrors);
    payload.socialLinks = JSON.stringify(links);
    payload.instagramUrl = instagramUrlOf(links);
  } else if (has('instagramUrl')) {
    const legacyUrl = String(emails.instagramUrl == null ? '' : emails.instagramUrl).trim();
    const err = legacyUrl ? validateSocialUrl(legacyUrl, networkOf('instagram')) : '';
    if (err) {
      errors.instagramUrl = err;
      return;
    }
    const links = mergeLegacyInstagram(parseSocialLinks(settingsModel.read().socialLinks), emails.instagramUrl);
    payload.socialLinks = JSON.stringify(links);
    payload.instagramUrl = legacyUrl;
  }
}

function pickGroup(body, group) {
  const value = body && body[group];
  return value && typeof value === 'object' ? value : null;
}

function getSettings(req, res) {
  const row = settingsModel.read();
  return res.json(shapeResponse(row, process.env, vatRegimeModel.inForceBlock(db)));
}

/**
 * Rule 28 — the server, not the operator, fills an empty sending server, and only on the save that
 * brings a password (the operator's own server, never the platform's —
 * specs/hosting/hosting-h1-fleet-runtime.md rules 18–19): the provider found from the sending address gives
 * the host and the security. A host saved, typed or explicitly emptied (`host` in the payload) is
 * the operator's choice and always wins; a provider not found leaves the host empty, to be typed.
 */
function needsDetectedServer(stored, payload, smtp) {
  if (!smtp || Object.prototype.hasOwnProperty.call(smtp, 'host')) return '';
  if (String(stored.smtpHost || '').trim()) return '';
  if (!payload.smtpPasswordEncrypted) return '';
  return resolveEmailIdentity({ ...stored, ...payload }).fromEmail;
}

async function updateSettings(req, res) {
  const body = req.body || {};
  const company = pickGroup(body, 'company');
  const quote = pickGroup(body, 'quote');
  const vat = pickGroup(body, 'vat');
  const accounting = pickGroup(body, 'accounting');
  const booking = pickGroup(body, 'booking');
  const directPayment = pickGroup(body, 'directPayment');
  const smtp = pickGroup(body, 'smtp');
  const notifications = pickGroup(body, 'notifications');
  const emails = pickGroup(body, 'emails');

  const payload = {};
  const errors = {};

  // Helper: applies a group of fields to the payload + runs validators.
  function applyGroup(input, schema) {
    if (!input) return;
    for (const { input: key, column, validator } of schema) {
      if (Object.prototype.hasOwnProperty.call(input, key)) {
        const value = input[key];
        if (!NOT_TEXT_COLUMNS.has(column) && value != null && typeof value !== 'string') {
          errors[column] = 'Texte attendu.';
          continue;
        }
        if (validator) {
          const err = validator(value);
          if (err) errors[column] = err;
        }
        // Boolean-shaped columns (smtpSecure, notificationsEnabled…) come from a
        // Switch on the client; normalize to 0/1 for SQLite.
        if (BOOLEAN_INT_COLUMNS.has(column)) {
          payload[column] = (value === true || value === 1 || value === '1') ? 1 : 0;
        } else if (column === 'companyPosition') {
          payload[column] = geoPosition.normalise(value) || '';
        } else if (TRIMMED_TEXT_COLUMNS.has(column) || column === 'arrivalName' || column === 'arrivalGooglePlaceId') {
          payload[column] = String(value == null ? '' : value).trim();
        } else {
          payload[column] = value;
        }
      }
    }
  }

  applyGroup(company, COMPANY_FIELDS);
  applyGuestContacts(company, payload, errors);
  applyGroup(quote, QUOTE_FIELDS);
  const vatChange = readVatGroup(vat, errors);
  applyGroup(smtp, SMTP_FIELDS);
  applyGroup(notifications, NOTIFICATIONS_FIELDS);
  applyGroup(emails, EMAILS_FIELDS);
  applySocialLinks(emails, payload, errors);
  applyGroup(accounting, ACCOUNTING_FIELDS);
  applyGroup(booking, BOOKING_FIELDS);
  applyGroup(directPayment, DIRECT_PAYMENT_FIELDS);

  // `fiscalYearEndMonth` is NOT NULL: an empty/null value (a Select cleared client-side) must
  // preserve the stored month rather than write 0. A valid one is coerced to a plain integer.
  if (Object.prototype.hasOwnProperty.call(payload, 'fiscalYearEndMonth')) {
    const month = payload.fiscalYearEndMonth;
    if (month === '' || month == null) delete payload.fiscalYearEndMonth;
    else payload.fiscalYearEndMonth = Math.trunc(Number(month));
  }

  // NOT NULL as well: a cleared field keeps the stored horizon.
  if (Object.prototype.hasOwnProperty.call(payload, 'bookingHorizonMonths')) {
    const months = payload.bookingHorizonMonths;
    if (months === '' || months == null) delete payload.bookingHorizonMonths;
    else payload.bookingHorizonMonths = Math.trunc(Number(months));
  }

  // Revenue goals (specs/accounting/finance-dashboard-redesign.md rule 27): one error per exercise, keyed
  // `revenueGoals.<key>` so the form can put each message under its own field. The submitted
  // exercises are merged into the stored ones — an exercise left out keeps its goal.
  if (accounting && Object.prototype.hasOwnProperty.call(accounting, 'revenueGoals')) {
    const { goals, errors: goalErrors } = validateRevenueGoals(accounting.revenueGoals);
    for (const [key, message] of Object.entries(goalErrors)) errors[`revenueGoals.${key}`] = message;
    if (!Object.keys(goalErrors).length) {
      payload.revenueGoals = mergeRevenueGoals(settingsModel.read().revenueGoals, goals);
    }
  }

  // SMTP password — 3-way semantics. Absent → preserve; '' → clear; non-empty → store.
  // Strip ALL whitespace before storing. Google App Passwords are displayed as 4 groups of 4 chars
  // separated by spaces (`abcd efgh ijkl mnop`); copy-pasting that verbatim breaks SMTP auth
  // because the transport sends the literal string with spaces. Pre-cleaning saves the admin from
  // a confusing "5.7.8 Username and Password not accepted" loop.
  if (smtp && Object.prototype.hasOwnProperty.call(smtp, 'password')) {
    const raw = smtp.password;
    payload.smtpPasswordEncrypted = raw == null ? '' : String(raw).replace(/\s+/g, '');
  }

  if (Object.keys(errors).length > 0) {
    const colorField = EMAIL_COLUMNS.find((column) => errors[column]);
    if (!colorField && errors.companyPosition) return res.status(400).json({ code: 'SETTINGS_INVALID', field: 'companyPosition', message: errors.companyPosition, errors });
    return res.status(400).json(colorField
      ? { code: 'INVALID_EMAIL_COLOR', field: colorField, message: errors[colorField], errors }
      : { code: 'SETTINGS_INVALID', errors });
  }

  const inForce = vatRegimeModel.inForce(db);
  const subject = !inForce || inForce.regime === vatRegime.REGIMES.SUBJECT;
  const refused = (subject && vatChange.legalMention !== undefined && 'legalMention')
    || (!subject && vatChange.rate !== undefined && vatChange.rate !== 0 && 'rate');
  if (!subject) delete vatChange.rate;
  if (subject) delete vatChange.legalMention;
  if (refused) {
    const { field, message } = VAT_REFUSALS[refused];
    return res.status(422).json({ code: 'SETTINGS_INVALID', errors: { [field]: message } });
  }

  const stored = settingsModel.read();
  if (vatChange.franchiseThreshold !== undefined) {
    const next = vatChange.franchiseThreshold;
    const before = stored.vatFranchiseThreshold == null || stored.vatFranchiseThreshold === '' ? null : Number(stored.vatFranchiseThreshold);
    const mentionAfter = vatChange.legalMention !== undefined ? vatChange.legalMention : inForce && inForce.legalMention;
    const applies = vatFranchise.franchiseApplies(inForce && { regime: inForce.regime, legalMention: mentionAfter });
    if (next === before) delete vatChange.franchiseThreshold;
    else if (next !== null && !applies) {
      return res.status(422).json({ code: 'SETTINGS_INVALID', errors: { vatFranchiseThreshold: vatFranchise.MESSAGES.notApplicable } });
    }
  }
  // Rule 28 — host and password both emptied: back to no server of its own, security included.
  if (payload.smtpHost === '' && (payload.smtpPasswordEncrypted === '' || (!stored.smtpPasswordSet && payload.smtpPasswordEncrypted === undefined))) {
    payload.smtpSecure = 0;
  }
  const address = needsDetectedServer(stored, payload, smtp);
  if (address) {
    const found = await smtpDetector.detect(address);
    if (found.status === 'found') {
      payload.smtpHost = found.provider.host;
      payload.smtpSecure = found.provider.secure ? 1 : 0;
    }
  }

  let notRepriced = [];
  let retiredLinks = [];
  db.transaction(() => {
    // Rule 27 — the stored tourist tax of the period's stays follows the rate the same way a switch's does.
    if (vatChange.rate !== undefined) {
      const edited = require('../../finance/models/vatRegimeSwitchModel').editRateInForce(db, vatChange.rate);
      notRepriced = edited.notRepriced;
      retiredLinks = edited.retiredLinks || [];
    }
    if (vatChange.legalMention !== undefined) vatRegimeModel.setMentionInForce(db, vatChange.legalMention);
    if (vatChange.franchiseThreshold !== undefined) settingsModel.setVatFranchiseThreshold(vatChange.franchiseThreshold, todayIso());
    settingsModel.upsert(payload);
  })();
  require('../../finance/models/vatRegimeSwitchModel').deactivateAfterCommit(retiredLinks);

  const row = settingsModel.read();
  // The push subject follows the company and sender addresses (specs/plugins/plugins-phase-p-productisation.md rule 18).
  if (company || smtp) require('../../emails/utils/vapid').ensureVapid(row);
  return res.json({ ...shapeResponse(row, process.env, vatRegimeModel.inForceBlock(db)), vatNotRepriced: notRepriced });
}

// Every extension a logo was ever stored under: WEBP and GIF were accepted before 2026-11-05.
const LOGO_EXTENSIONS = [...ALLOWED.image.ext, '.webp', '.gif'];

// specs/settings/settings.md rule 8 — judged on its first bytes and a whole decode before anything is written; what is stored is
// what the image library wrote again, named after the format its bytes hold (a JPEG named .png is a JPEG); once stored,
// the company-logo files of the other extensions go, so no former logo stays public.
async function storeLogo(req, res, { base, save, responseKey }) {
  if (!req.file) {
    return res.status(400).json({ error: 'Aucun fichier fourni.' });
  }
  const printable = await printableLogo(req.file.buffer);
  if (!printable) return res.status(400).json({ error: LOGO_FORMAT_REFUSAL });
  const filename = `${base}${printable.ext}`;
  try {
    fs.writeFileSync(path.join(uploadsDir, filename), printable.bytes);
  } catch (err) {
    console.error('[settings.logo] write', err && err.code);
    return res.status(500).json({ error: 'Fichier non enregistré.' });
  }
  for (const ext of LOGO_EXTENSIONS) {
    const other = `${base}${ext}`;
    if (other === filename) continue;
    try { fs.rmSync(path.join(uploadsDir, other), { force: true }); } catch (_) { /* best-effort */ }
  }
  const logoPath = `/uploads/${filename}`;
  save(logoPath);
  return res.json({ company: { [responseKey]: logoPath } });
}

function removeLogo(res, { column, save, responseKey }) {
  const row = settingsModel.read();
  if (row[column]) {
    const absPath = path.join(uploadsDir, path.basename(row[column]));
    if (fs.existsSync(absPath)) {
      try { fs.unlinkSync(absPath); } catch (_) { /* best-effort */ }
    }
  }
  save('');
  return res.json({ company: { [responseKey]: '' } });
}

const uploadLogo = (req, res) => storeLogo(req, res, { base: 'company-logo', save: settingsModel.updateLogoPath, responseKey: 'logoPath' });
const deleteLogo = (req, res) => removeLogo(res, { column: 'companyLogoPath', save: settingsModel.updateLogoPath, responseKey: 'logoPath' });

// specs/emails/guest-email-branding.md rule 4bis — the optional logo for the guest emails' night variant: same checks, same
// storage as the company logo, under its own name.
const uploadLogoDark = (req, res) => storeLogo(req, res, { base: 'company-logo-dark', save: settingsModel.updateLogoDarkPath, responseKey: 'logoDarkPath' });
const deleteLogoDark = (req, res) => removeLogo(res, { column: 'companyLogoDarkPath', save: settingsModel.updateLogoDarkPath, responseKey: 'logoDarkPath' });

// POST /api/settings/smtp-test — sends "Email de test GuestFlow" to the current admin's email.
// Returns 200 { ok: true } on transport success, 400 with a code on configuration / transport
// failure. Used by the "Envoyer un mail de test" button on the SMTP card in /parametres.
async function sendSmtpTest(req, res) {
  if (!settingsModel.smtpConfigured()) {
    return res.status(400).json({ error: 'SMTP_NOT_CONFIGURED', message: 'Envoi d’e-mails non configuré.' });
  }
  const recipient = req.user && req.user.email;
  if (!recipient) {
    return res.status(400).json({ error: 'NO_RECIPIENT', detail: 'Aucune adresse email rattachée à votre compte.' });
  }
  try {
    const svc = createEmailService(settingsModel.decryptedSmtpSettings());
    await svc.sendTest(recipient);
    return res.json({ ok: true, recipient });
  } catch (err) {
    if (err && err.code === 'EMAIL_NOT_CONFIGURED') {
      return res.status(400).json({ error: 'SMTP_NOT_CONFIGURED', message: 'Envoi d’e-mails non configuré.' });
    }
    // Don't echo the raw transport error back (it can include hostnames, library versions,
    // file paths). Log server-side for diagnosis, send a stable error code to the client.
    // Spotted in the 2026-06-01 security audit (finding M3).
    console.error('[settingsController.sendSmtpTest]', err);
    return res.status(400).json({ error: 'SMTP_TEST_FAILED', message: 'Envoi d’essai refusé par le serveur d’e-mails.' });
  }
}

/**
 * POST /api/settings/smtp-detect { address? } — rule 28: what the Envoi card proposes for an address
 * (the typed one, else the sending address as saved). Never writes.
 *   → { address, found, provider: { id, name, host, secure, port, hint } | null, message }
 */
async function detectSmtp(req, res) {
  const typed = req.body && typeof req.body.address === 'string' ? req.body.address.trim() : '';
  const address = typed || resolveEmailIdentity(settingsModel.read()).fromEmail;
  const result = await smtpDetector.detect(address);
  return res.json({
    address,
    status: result.status,
    found: result.status === 'found',
    provider: result.status === 'found' ? result.provider : null,
    message: detectionMessage(result),
  });
}

module.exports = {
  detectSmtp,
  getSettings,
  updateSettings,
  uploadLogo,
  deleteLogo,
  uploadLogoDark,
  deleteLogoDark,
  sendSmtpTest,
  // exported for tests
  __test: {
    SMTP_FIELDS,
    setSmtpDetector(detector) { smtpDetector = detector; },
  },
};
