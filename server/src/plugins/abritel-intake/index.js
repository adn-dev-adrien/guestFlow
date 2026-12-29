/**
 * Saisie Abritel (specs/platforms/abritel-mail-intake.md). Reads Abritel's booking mails in the mailbox GuestFlow sends
 * from, and fills the matching iCal fiche — guest, relay e-mail address, party, booking number, message and « Paiement
 * plateforme » — through the fiche's own save path.
 */

const sdk = require('../sdk');
const { table } = require('./intakesModel');
const { createIntakeService } = require('./intakeService');

const id = 'abritel-intake';

const validateHours = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 24 ? null : 'Une fréquence entre 1 et 24 heures.';
};
const validateListingNumbers = (v) => {
  try {
    const map = JSON.parse(v || '{}');
    const ok = map && typeof map === 'object' && !Array.isArray(map)
      && Object.entries(map).every(([k, n]) => /^\d+$/.test(k) && /^\d*$/.test(String(n)));
    return ok ? null : 'Un numéro d’annonce est fait de chiffres.';
  } catch {
    return 'Correspondance illisible.';
  }
};

function register(ctx) {
  const unknownLogementKey = sdk.unknownLogementKey(ctx, 'listingNumbers');
  const validateMap = (v) => validateListingNumbers(v) || unknownLogementKey(v);
  ctx.settings.declare([
    { key: 'senderAddress', supportLocked: true, default: 'sender@messages.homeaway.com' },
    { key: 'imapHost', supportLocked: true, default: '', validate: (v) => (!v || sdk.mailbox.resolveImapHost(ctx.core.settings.mailbox().host, v) === String(v).trim().toLowerCase() ? null : 'Un serveur du même domaine que le serveur d’envoi.') },
    { key: 'imapPort', supportLocked: true, default: '993' },
    { key: 'pollEveryHours', default: '3', validate: validateHours },
    { key: 'listingNumbers', default: '{}', validate: validateMap },
    { key: 'autoApply', default: '1' },
    { key: 'senderDomains', supportLocked: true, default: '' },
    { key: 'trustedAuthservId', supportLocked: true, default: '' },
    { key: 'lastRunAt', internal: true, default: '' },
    { key: 'lastOutcome', internal: true, default: '' },
    { key: 'unreadMails', internal: true, default: '0' },
    { key: 'unreadStreak', internal: true, default: '0' },
  ]);

  const options = () => sdk.coreModule('optionsModel');

  const createService = ({ intakes, mailboxConfig }) => createIntakeService({
    log: (line) => ctx.log.warn(line),
    intakes,
    parserVersion: sdk.manifestVersion(__dirname),
    settings: {
      mailbox: mailboxConfig,
      sender: () => ctx.settings.get('senderAddress'),
      authentication: () => ({ allowedDomains: ctx.settings.get('senderDomains'), trustedAuthservId: ctx.settings.get('trustedAuthservId') }),
      listingNumbers: () => JSON.parse(ctx.settings.get('listingNumbers') || '{}'),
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
      composesStay: ctx.core.reservations.composesStay,
      platformCommission: ctx.core.reservations.platformCommission,
      suggestBeds: ctx.core.reservations.suggestBeds,
    },
  });

  sdk.mailIntake.mount(ctx, {
    table,
    path: '/api/abritel-intake',
    attention: { key: 'abritel-intake', rank: 67, summarize: require('./attention').summarize },
    bootDelayMs: 4 * 60 * 1000,
    dataLabel: (n) => (n > 1 ? `${n} mails Abritel lus` : '1 mail Abritel lu'),
    createService,
  });

  // specs/plugins/plugins-list-detail.md rule 16 — typed in the property sheet (declared last: the main mount stays the plugin's first).
  ctx.propertyIdentifier({
    path: '/api/abritel-intake/properties',
    key: 'listingNumbers',
    validate: validateMap,
    read: (entry) => ({ value: String(entry || '') }),
    write: (entry, value) => String(value).trim(),
    describe: (entry) => String(entry || ''),
  });
}

module.exports = { id, register };
