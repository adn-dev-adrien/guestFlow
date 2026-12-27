/**
 * Saisie Gîtes de France (specs/platforms/gites-de-france-mail-intake.md). Reads the centrale's « nouvelle
 * réservation » mails in the mailbox GuestFlow sends from, and fills the matching iCal fiche — guest,
 * party, booking number, supplements and « Paiement plateforme » — through the fiche's own save path.
 */

const sdk = require('../sdk');
const { table } = require('./intakesModel');
const { createIntakeService } = require('./intakeService');

const id = 'gites-de-france-intake';

const validateHours = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 24 ? null : 'Une fréquence entre 1 et 24 heures.';
};
const validateGiteNumbers = (v) => {
  try {
    const map = JSON.parse(v || '{}');
    const ok = map && typeof map === 'object' && !Array.isArray(map)
      && Object.entries(map).every(([k, g]) => /^\d+$/.test(k) && /^\d*$/.test(String(g)));
    return ok ? null : 'Un numéro de gîte est fait de chiffres.';
  } catch {
    return 'Correspondance illisible.';
  }
};

function register(ctx) {
  const unknownLogementKey = sdk.unknownLogementKey(ctx, 'giteNumbers');
  const validateMap = (v) => validateGiteNumbers(v) || unknownLogementKey(v);
  ctx.settings.declare([
    { key: 'senderAddress', supportLocked: true, default: 'resa@gdf07.com' },
    { key: 'imapHost', supportLocked: true, default: '', validate: (v) => (!v || sdk.mailbox.resolveImapHost(ctx.core.settings.mailbox().host, v) === String(v).trim().toLowerCase() ? null : 'Un serveur du même domaine que le serveur d’envoi.') },
    { key: 'imapPort', supportLocked: true, default: '993' },
    { key: 'pollEveryHours', default: '3', validate: validateHours },
    { key: 'giteNumbers', default: '{}', validate: validateMap },
    { key: 'autoApply', default: '1' },
    { key: 'senderDomains', supportLocked: true, default: '' },
    { key: 'trustedAuthservId', supportLocked: true, default: '' },
    { key: 'lastRunAt', internal: true, default: '' },
    { key: 'lastOutcome', internal: true, default: '' },
    { key: 'unreadMails', internal: true, default: '0' },
    { key: 'unreadStreak', internal: true, default: '0' },
  ]);

  const platforms = () => sdk.coreModule('platformsModel');
  const options = () => sdk.coreModule('optionsModel');

  const createService = ({ intakes, mailboxConfig }) => createIntakeService({
    log: (line) => ctx.log.warn(line),
    intakes,
    parserVersion: sdk.manifestVersion(__dirname),
    settings: {
      mailbox: mailboxConfig,
      sender: () => ctx.settings.get('senderAddress'),
      authentication: () => ({ allowedDomains: ctx.settings.get('senderDomains'), trustedAuthservId: ctx.settings.get('trustedAuthservId') }),
      giteNumbers: () => JSON.parse(ctx.settings.get('giteNumbers') || '{}'),
      autoApply: () => String(ctx.settings.get('autoApply')) !== '0',
    },
    readMails: (cfg, handlers) => sdk.mailbox.readMailsFrom({ ...cfg, ...handlers, log: (line) => ctx.log.warn(line) }),
    findReservations: ({ propertyIds, startDate, endDate }) => ctx.db.prepare(`
      SELECT id, propertyId, platform, kind, sourceType, icalSyncLocked, platformGrossAmount, cancelledAt FROM read_reservations
      WHERE propertyId IN (${propertyIds.map(() => '?').join(',')}) AND startDate = ? AND endDate = ?`)
      .all(...propertyIds, startDate, endDate),
    commissionPercent: (platform) => Number((platforms().findByName(platform) || {}).commissionPercent || 0),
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

  // Rule 31(c) — the guard lives in the SDK mount (specs/plugins/sdk-mail-intake-base.md rule 5); rule 2 — every `pollEveryHours`.
  sdk.mailIntake.mount(ctx, {
    table,
    path: '/api/gdf-intake',
    attention: { key: 'gdf-intake', rank: 60, summarize: require('./attention').summarize },
    bootDelayMs: 2 * 60 * 1000,
    dataLabel: (n) => (n > 1 ? `${n} mails de réservation lus` : '1 mail de réservation lu'),
    createService,
  });

  // specs/plugins/plugins-list-detail.md rule 16 — typed in the property sheet (declared last: the main mount stays the plugin's first).
  ctx.propertyIdentifier({
    path: '/api/gdf-intake/properties',
    key: 'giteNumbers',
    validate: validateMap,
    read: (entry) => ({ value: String(entry || '') }),
    write: (entry, value) => String(value).trim(),
    describe: (entry) => String(entry || ''),
  });
}

module.exports = { id, register };
