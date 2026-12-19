/**
 * Settings response shaping — pure helpers that turn a flat DB row into the
 * wrapped { company, quote, smtp, … } payload returned by the API.
 * The Google Calendar block moved to its own endpoint (GET /api/google-calendar/status)
 * with the OAuth rework — see specs/settings/google-calendar-oauth-rework.md.
 */

const { resolveEmailIdentity } = require('../../../shared/emailIdentity');
const { readRevenueGoals } = require('./revenueGoals');
const platformMail = require('./platformMail');
const { franchiseApplies } = require('./vatFranchise');
const { companyTvaOf, bankAccountHolderOf, googleReviewUrlOf } = require('./settingsDerived');
const depositRule = require('./depositRule');
const { effectiveSocialLinks, publicNetworks } = require('./socialLinks');

function formatUpdatedAtLabel(updatedAt) {
  if (!updatedAt) return null;
  // SQLite "datetime('now')" returns "YYYY-MM-DD HH:MM:SS" in UTC.
  const date = new Date(`${String(updatedAt).replace(' ', 'T')}Z`);
  if (Number.isNaN(date.getTime())) return null;
  const dateFmt = new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    timeZone: 'Europe/Paris',
  });
  const timeFmt = new Intl.DateTimeFormat('fr-FR', {
    hour: '2-digit', minute: '2-digit',
    timeZone: 'Europe/Paris',
  });
  return `${dateFmt.format(date)} à ${timeFmt.format(date)}`;
}

const safeStr = (v) => String(v == null ? '' : v);

/** The stored contact list, each row with its five fields as text; `[]` when unreadable. */
function readGuestContacts(json) {
  let list;
  try { list = JSON.parse(json || '[]'); } catch (e) { return []; }
  if (!Array.isArray(list)) return [];
  return list.filter((row) => row && typeof row === 'object').map((row) => ['name', 'role', 'phone', 'whatsapp', 'email']
    .reduce((out, key) => ({ ...out, [key]: safeStr(row[key]).trim() }), {}));
}

/**
 * @param {object} row  settingsModel.read()
 * @param {object} env
 * @param {{ regime, rate, legalMention }} [vat]  the regime in force (vatRegimeModel.inForceBlock); absent →
 *   the settings row's own rate, as a schema without periods holds it
 */
function shapeResponse(row, env = process.env, vat = null) {
  const identity = resolveEmailIdentity(row);

  return {
    company: {
      name: safeStr(row.companyName).trim(),
      address: safeStr(row.companyAddress),
      position: safeStr(row.companyPosition).trim(),
      // specs/guest-app/guest-app-establishment-contacts-and-directions.md rules 2, 7 — what the guest app shows.
      arrivalName: safeStr(row.arrivalName).trim(),
      googlePlaceId: safeStr(row.arrivalGooglePlaceId).trim(),
      guestContacts: readGuestContacts(row.guestContactsJson),
      email: safeStr(row.companyEmail).trim(),
      phone: safeStr(row.companyPhone).trim(),
      siret: safeStr(row.companySiret).trim(),
      tva: safeStr(row.companyTva).trim(),
      iban: safeStr(row.companyIban).trim(),
      bic: safeStr(row.companyBic).trim(),
      bankName: safeStr(row.companyBankName).trim(),
      logoPath: safeStr(row.companyLogoPath),
      logoDarkPath: safeStr(row.companyLogoDarkPath),
      // Domain gate/access code shown on the arrival SAS (specs/sas/arrival-departure-sas.md §3.5).
      // Must round-trip through GET /settings so the field is populated on page load, not just
      // writable — otherwise the client always shows it empty.
      portalCode: safeStr(row.portalCode).trim(),
    },
    quote: {
      footerText: safeStr(row.quoteFooterText),
      footerTextEn: safeStr(row.quoteFooterTextEn),
      validityDays: Number(row.quoteValidityDays) || 30,
    },
    vat: {
      ...(vat || { regime: 'subject', rate: row.vatRate == null ? 10 : Number(row.vatRate), legalMention: null }),
      // specs/accounting/vat-optional-mode.md rule 36 — the threshold stays stored, unused, outside the franchise.
      franchise: {
        applies: franchiseApplies(vat),
        threshold: row.vatFranchiseThreshold == null || row.vatFranchiseThreshold === '' ? null : Number(row.vatFranchiseThreshold),
        setAt: row.vatFranchiseThreshold == null || row.vatFranchiseThreshold === '' ? null : (row.vatFranchiseThresholdSetAt || null),
      },
    },
    // Accounting block (specs/accounting/fiscal-year-and-nights-sold.md §4.3). `fiscalYearEndMonth` is the month
    // the books are closed on; 12 (calendar year) when unset. Every annual window of the Suivi
    // financier is derived from it server-side.
    accounting: {
      fiscalYearEndMonth: row.fiscalYearEndMonth == null ? 12 : Number(row.fiscalYearEndMonth),
      // specs/accounting/finance-dashboard-redesign.md §3.8 — `{ "<exercise key>": amount }`, {} when none.
      revenueGoals: readRevenueGoals(row.revenueGoals),
    },
    // How far ahead the public may book a lodging, in months (specs/gift-vouchers/gift-voucher-campaigns.md rule 51).
    booking: {
      horizonMonths: Number(row.bookingHorizonMonths) || 12,
    },
    // The direct-stay payment policy (specs/payments/quote-full-or-installments.md rules 1-2).
    directPayment: {
      depositEnabled: Number(row.directDepositEnabled) === 1,
      quoteInstallmentsEnabled: Number(row.quoteInstallmentsEnabled) === 1,
    },
    // SMTP block. The password is masked: the row comes from settingsModel.read(), which
    // substitutes smtpPasswordEncrypted with the boolean smtpPasswordSet. `fromEmail`, `username` and
    // `fromName` are the operator's OVERRIDES ('' = derived); `derived` is what each one falls back to
    // when left empty (specs/settings/settings-rationalization.md rule 12) — the form shows it as « = … ».
    // No port: it follows `secure` (rule 11).
    smtp: {
      host: safeStr(row.smtpHost).trim(),
      secure: Number(row.smtpSecure) === 1,
      username: safeStr(row.smtpUsername).trim(),
      passwordSet: Boolean(row.smtpPasswordSet),
      fromEmail: safeStr(row.smtpFromEmail).trim(),
      fromName: safeStr(row.smtpFromName).trim(),
      publicUrl: safeStr(row.publicUrl).trim(),
      // specs/emails/guest-email-branding.md rule 5 — '' = Maison's colour.
      emailColorPage: safeStr(row.emailColorPage).trim(),
      emailColorAccent: safeStr(row.emailColorAccent).trim(),
      emailColorLink: safeStr(row.emailColorLink).trim(),
      derived: {
        fromEmail: safeStr(row.companyEmail).trim(),
        username: identity.fromEmail,
        fromName: resolveEmailIdentity({ companyName: row.companyName }).fromName,
        // specs/hosting/hosting-h1-fleet-runtime.md rule 25 — the address the hosting gives the instance.
        publicUrl: safeStr(env.GUESTFLOW_PUBLIC_URL).trim(),
      },
      // specs/hosting/hosting-h1-fleet-runtime.md rule 19 — a hosted instance offers the platform's sender.
      // `active` while no host of its own is saved; `replyTo` is where the guests' answers go.
      platform: platformMail.available(env) ? {
        available: true,
        active: !safeStr(row.smtpHost).trim(),
        replyTo: identity.fromEmail,
      } : { available: false, active: false, replyTo: '' },
    },
    // Booking notifications block (specs/site/site-booking-notifications.md §4.3). `enabled` defaults ON
    // (only an explicit 0 turns it off). `recipientEmail` is the override; `derivedRecipient` is where
    // the emails go when it is left empty — the sending address.
    notifications: {
      enabled: Number(row.notificationsEnabled) !== 0,
      // Per-channel switch for the iCal/platform new-reservation email; default ON.
      icalReservationEnabled: Number(row.notifyIcalReservationEnabled) !== 0,
      recipientEmail: safeStr(row.notificationRecipientEmail).trim(),
      derivedRecipient: identity.fromEmail,
    },
    // Guest-email content (specs/emails/guest-email-sequence.md §6.2). Automatic sending is decided per
    // template since specs/settings/settings-rationalization.md rule 17b — there is no master switch here.
    emails: {
      // Read-only: set by the server when a sequence template first goes « auto ».
      sequenceStartDate: row.guestSequenceStartDate || null,
      googleReviewUrl: row.googleReviewUrl || '',
      instagramUrl: row.instagramUrl || '',
      socialLinks: effectiveSocialLinks(row),
      socialNetworks: publicNetworks(),
    },
    // specs/settings/settings-fewer-fields.md rules 9 and 13-15 — what an empty field stands for, read-only.
    derived: {
      companyTva: companyTvaOf(row, { notSubject: Boolean(vat) && vat.regime === 'not_subject' }),
      bankAccountHolder: bankAccountHolderOf(row),
      googleReviewUrl: googleReviewUrlOf(row),
      depositRule: { general: depositRule.general() },
    },
    updatedAt: row.updatedAt || null,
    updatedAtLabel: formatUpdatedAtLabel(row.updatedAt),
  };
}

module.exports = {
  shapeResponse,
  __test: {
    formatUpdatedAtLabel,
  },
};
