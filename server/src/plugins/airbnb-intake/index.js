/**
 * Saisie Airbnb (specs/platforms/airbnb-mail-intake.md). Reads Airbnb's « Réservation confirmée » mails in the
 * mailbox GuestFlow sends from, and fills the matching iCal fiche — guest, party, confirmation code,
 * message and « Paiement plateforme » — through the fiche's own save path.
 */

const sdk = require('../sdk');
const { table } = require('./intakesModel');
const { createIntakeService } = require('./intakeService');
const { listingIdOf, detectedFromIcal, listingPairs } = require('./listings');

const id = 'airbnb-intake';

const validateHours = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 24 ? null : 'Une fréquence entre 1 et 24 heures.';
};
const validateListings = (v) => {
  try {
    const map = JSON.parse(v || '{}');
    const ok = map && typeof map === 'object' && !Array.isArray(map)
      && Object.entries(map).every(([k, value]) => /^\d+$/.test(k) && (!String(value || '').trim() || listingIdOf(value)));
    return ok ? null : 'Une annonce Airbnb est un numéro, ou un lien airbnb.fr/rooms/…';
  } catch {
    return 'Correspondance illisible.';
  }
};

function register(ctx) {
  const unknownLogementKey = sdk.unknownLogementKey(ctx, 'listings');
  const validateMap = (v) => validateListings(v) || unknownLogementKey(v);
  ctx.settings.declare([
    { key: 'senderAddress', supportLocked: true, default: 'automated@airbnb.com' },
    { key: 'imapHost', supportLocked: true, default: '', validate: (v) => (!v || sdk.mailbox.resolveImapHost(ctx.core.settings.mailbox().host, v) === String(v).trim().toLowerCase() ? null : 'Un serveur du même domaine que le serveur d’envoi.') },
    { key: 'imapPort', supportLocked: true, default: '993' },
    { key: 'pollEveryHours', default: '3', validate: validateHours },
    { key: 'listings', default: '{}', validate: validateMap },
    { key: 'autoApply', default: '1' },
    { key: 'senderDomains', supportLocked: true, default: '' },
    { key: 'trustedAuthservId', supportLocked: true, default: '' },
    { key: 'lastRunAt', internal: true, default: '' },
    { key: 'unreadMails', internal: true, default: '0' },
    { key: 'unreadStreak', internal: true, default: '0' },
  ]);

  const options = () => sdk.coreModule('optionsModel');

  // Rule 11 — every property with an Airbnb iCal feed is covered without typing anything.
  const detectedListings = () => detectedFromIcal(ctx.db.prepare(
    `SELECT propertyId, url FROM read_ical_sources WHERE COALESCE(isActive, 1) = 1 AND COALESCE(disabled, 0) = 0
     AND lower(url) LIKE '%airbnb.%/calendar/ical/%'`).all());
  // specs/plugins/plugins-list-detail.md rule 16 — typed in the property sheet; the field only overrides the detected listing.
  const detectedFor = (propertyId) => (detectedListings()[propertyId] || [])[0] || '';
  const listings = () => listingPairs({ detected: detectedListings(), manual: JSON.parse(ctx.settings.get('listings') || '{}') });

  const createService = ({ intakes, mailboxConfig }) => createIntakeService({
    log: (line) => ctx.log.warn(line),
    intakes,
    parserVersion: sdk.manifestVersion(__dirname),
    settings: {
      mailbox: mailboxConfig,
      sender: () => ctx.settings.get('senderAddress'),
      authentication: () => ({ allowedDomains: ctx.settings.get('senderDomains'), trustedAuthservId: ctx.settings.get('trustedAuthservId') }),
      listings,
      autoApply: () => String(ctx.settings.get('autoApply')) !== '0',
    },
    readMails: (cfg, handlers) => sdk.mailbox.readMailsFrom({ ...cfg, ...handlers, log: (line) => ctx.log.warn(line) }),
    findReservations: ({ propertyIds, startDate, endDate }) => ctx.db.prepare(`
      SELECT id, propertyId, platform, kind, sourceType, icalSyncLocked, platformGrossAmount, cancelledAt FROM read_reservations
      WHERE propertyId IN (${propertyIds.map(() => '?').join(',')}) AND startDate = ? AND endDate = ?`)
      .all(...propertyIds, startDate, endDate),
    propertyOptions: (propertyId) => options().listForProperty(propertyId),
    getReservation: (reservationId) => ctx.core.reservations.getByIdWithDetails(reservationId),
    core: {
      updateReservation: ctx.core.reservations.update,
      updateBody: ctx.core.reservations.updateBody,
      suggestBeds: ctx.core.reservations.suggestBeds,
      platformCommission: ctx.core.reservations.platformCommission,
      // Rules 5 and 20 — the mode of the fiche's own platform row (« Airbnb », or a renamed / second Airbnb channel): what its tax box means.
      touristTaxMode: (propertyId, platform) => ctx.core.reservations.touristTaxMode(propertyId, platform),
    },
  });

  // Rule 31(c) — the guard lives in the SDK mount (specs/plugins/sdk-mail-intake-base.md rule 5); rule 2 — every `pollEveryHours`.
  const { service } = sdk.mailIntake.mount(ctx, {
    table,
    path: '/api/airbnb-intake',
    attention: { key: 'airbnb-intake', rank: 65, summarize: require('./attention').summarize },
    bootDelayMs: 3 * 60 * 1000,
    dataLabel: (n) => (n > 1 ? `${n} mails Airbnb lus` : '1 mail Airbnb lu'),
    createService,
    mailboxInfo: () => ({ detected: Object.fromEntries(Object.entries(detectedListings()).map(([propertyId, ids]) => [propertyId, ids[0]])) }),
  });

  // specs/platforms/ical-date-change-auto-approval.md rule 7 — a stay moved by Airbnb opens on the page of its confirmation mail, when the stay has one.
  ctx.platformLinks.provide('airbnb', (reservation) => service().blockFor(reservation.id)?.airbnbUrl || null);

  // specs/plugins/plugins-list-detail.md rule 16 — typed in the property sheet (declared last: the main mount stays the plugin's first).
  ctx.propertyIdentifier({
    path: '/api/airbnb-intake/properties',
    key: 'listings',
    validate: validateMap,
    read: (entry, propertyId) => ({ value: String(entry || ''), detected: detectedFor(propertyId) || null }),
    write: (entry, value) => String(value).trim(),
    describe: (entry, propertyId) => listingIdOf(entry) || detectedFor(propertyId),
  });
}

module.exports = { id, register };
