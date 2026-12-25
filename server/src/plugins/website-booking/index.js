/**
 * Réservation depuis le site (WordPress) — module per specs/plugins/plugins-phase-2-hosts.md §3.F.
 *
 * Owns the public API the site calls (`/public/v1`, except `/public/v1/gate`), its key, the
 * « Demandes du site » alert and the CGV enforcement switch. The CGV themselves, the acceptances, the
 * request origin and the « Nouvelle demande de devis » notification stay core (rule 26).
 */

const sdk = require('../sdk');
const { PUBLIC_PREFIXES, buildPublicMounts } = require('./routes');
const settings = require('./settings');
const { buildEnforcementController } = require('./enforcementController');
const { buildPendingController } = require('./pendingController');
const { buildSiteConnectionController, KEY_NAME } = require('./siteConnectionController');
const requestStore = require('./requestStore');
const quoteMail = require('./quoteMail');
const challenge = require('./challenge');
const { runRequestPurge } = require('./requestPurge');
const { proofEnforced, CHALLENGE_PLUGIN_VERSION } = require('./controllers/publicChallengeController');

const id = 'website-booking';

const ERASED_LABELS = {
  requireTermsAcceptance: 'le réglage d’exigence des CGV',
  lastSeenPluginVersion: 'la dernière version du plugin WordPress vue',
  proofEnforcedSince: 'la vérification anti-robot devenue obligatoire',
};

function register(ctx) {
  ctx.settings.declare(settings.DECLARED);
  settings.bindStore(ctx.settings);
  ctx.migrations([
    // specs/site/public-request-abuse-and-grouping.md §5 — spent challenges, the request log, the stays.
    { name: 'public_request_tables_v1', up: (db) => db.exec(requestStore.TABLES_SQL) },
    // Review of PR #805 — issued challenges and the appended-message count.
    { name: 'public_request_tables_v2', up: (db) => requestStore.migrateV2(db) },
    // Rule 29 (2026-10-27 spec review) — issued challenges no longer count: their table goes.
    { name: 'public_request_tables_v3', up: requestStore.migrateV3 },
    // specs/emails/site-quote-email.md §5 — the devis awaiting their quote e-mail.
    { name: 'site_quote_mails_v1', up: (db) => db.exec(quoteMail.TABLE_SQL) },
    // specs/site/site-welcome-badges-groups-contact.md §5 — the contact form's per-e-mail limit (a keyed hash and a time).
    { name: 'contact_log_v1', up: (db) => db.exec(requestStore.CONTACT_LOG_SQL) },
  ]);

  // Rule 24 — the key exists only once the plugin is installed. Never logged: the operator copies it
  // from Paramètres › Plugins into the WordPress proxy settings (rule 30). An uninstall never
  // rotates it.
  const ensureApiKey = () => {
    sdk.secrets.getOrCreate(KEY_NAME, 32, { rotatable: true });
    ctx.log.info(`${KEY_NAME} ready — shown in Paramètres › Plugins › Réservation depuis le site.`);
    // Roostview's own key (specs/plugins/roostview-api-key.md): read-only on the catalogue, availability and
    // quotes, distinct from the site's so either can be revoked alone. Never logged.
    sdk.secrets.getOrCreate('ROOSTVIEW_API_KEY', 32);
    ctx.log.info('ROOSTVIEW_API_KEY ready in server/.env.local — paste it into Roostview › Réglages › GuestFlow.');
    // The key the proof-of-work challenges are signed with (specs/site/public-request-abuse-and-grouping.md
    // rule 1). Never leaves the server.
    sdk.secrets.getOrCreate(challenge.SECRET_NAME, 32);
  };
  ctx.onInstall(ensureApiKey);
  ctx.onBoot(ensureApiKey);

  const connection = buildSiteConnectionController({
    publicUrl: () => ctx.core.settings.publicUrl(),
    ensureKey: () => sdk.secrets.getOrCreate(KEY_NAME, 32, { rotatable: true }),
    rotateKey: () => sdk.secrets.rotate(KEY_NAME, 32),
    // The transition edge case: the tab says when the site's plugin does not solve challenges yet.
    antiBot: () => ({
      active: proofEnforced(),
      pluginVersion: settings.termsSettings().lastSeenPluginVersion || null,
      requiredVersion: CHALLENGE_PLUGIN_VERSION,
    }),
  });
  ctx.route('get', '/api/settings/website-connection', connection.get);
  ctx.route('post', '/api/settings/website-connection/regenerate', connection.regenerate);
  // Both hand out or rotate the key WordPress holds: a support session is refused them
  // (specs/hosting/hosting-h2-account-security.md rule 23).
  ctx.secretRoutes([{ method: '*', re: /^\/settings\/website-connection(\/regenerate)?$/ }]);

  // The controllers bind core models when they load; the routers are built on the first request,
  // not at register, which runs early in the boot (and in suites without a database).
  let mounts = null;
  const publicMount = (path) => (req, res, next) => {
    if (!mounts) mounts = new Map(buildPublicMounts().map((m) => [m.path, m.router]));
    return mounts.get(path)(req, res, next);
  };
  PUBLIC_PREFIXES.forEach((path) => ctx.mount(path, publicMount(path), { public: true }));
  // specs/clients/client-purchases-and-merge.md rule 12 — the merged record goes, so the requests it created forget it: the kept record was not created by them,
  // and the 30-day purge deletes the client a request created (requestPurge.js), which must never be the kept one.
  ctx.clientMerge(({ fromId }) => {
    try {
      return { moved: { 'Demandes du site': ctx.db.prepare('UPDATE public_request_stays SET createdClientId = NULL WHERE createdClientId = ?').run(Number(fromId)).changes } };
    } catch (err) {
      if (/no such table/.test(String(err && err.message))) return { moved: {} };
      throw err;
    }
  });

  const pending = buildPendingController({
    listPendingPublicDevis: () => sdk.coreModule('reservationsModel').listPendingPublicDevis(),
    // Rule 11 — the requests of the last hour, for the « trafic inhabituel » line.
    requestsLastHour: () => requestStore.countRecent({ windowMs: 60 * 60 * 1000 }),
  });
  ctx.route('get', '/api/dashboard/public-devis-pending', pending.list);
  ctx.attention({ key: 'site-requests', rank: 20, handler: pending.list, summarize: require('./attention').summarize });

  const enforcement = buildEnforcementController({
    settings,
    currentTerms: () => sdk.coreModule('termsModel').getCurrent(),
  });
  // Rule 10 — every day, the website requests nobody touched in 30 days go, with their lone client.
  ctx.jobs.every({
    name: 'request-purge',
    intervalMs: 24 * 60 * 60 * 1000,
    bootDelayMs: 10 * 60 * 1000,
    run: () => {
      const { deleted, clientsDeleted } = runRequestPurge();
      if (deleted) ctx.log.info(`${deleted} demande(s) du site non traitée(s) depuis 30 jours supprimée(s), ${clientsDeleted} client(s) avec`);
    },
  });

  // specs/emails/site-quote-email.md rules 2-4, 19 — the quote e-mail leaves once, 15 minutes after the request; a failed delivery is
  // not retried (RL3-2). The grouped notification has the same cadence.
  ctx.jobs.every({
    name: 'site-quote-mail',
    intervalMs: 60 * 1000,
    bootDelayMs: 50 * 1000,
    run: async () => {
      const done = await quoteMail.flushDue();
      if (done.sent || done.queued) ctx.log.info(`${done.sent} devis envoyé(s), ${done.queued} proposé(s) dans « E-mails à envoyer »`);
    },
  });

  // specs/site/promo-codes.md rules 2, 12, 19 (SDK 2.78.0) — what a promo code may discount here: the stays, per property (read live: a new property is in the form by itself).
  ctx.promoTarget({
    kind: 'lodging',
    label: 'Séjours',
    items: () => sdk.coreModule('propertiesModel').list().map((property) => ({ id: Number(property.id), label: String(property.name || `Logement ${property.id}`) })),
    // Rule 9 — a stay's use is held while its devis lives: a devis deleted, or past its validity and not converted, gives it back (converting it later counts it again).
    stillHeld: (ref) => require('./publicPromo').stillHeld(ctx.db, ref),
  });

  ctx.route('get', '/api/terms/online-booking', enforcement.get);
  ctx.route('put', '/api/terms/enforcement', enforcement.update);

  // Rule 27 — the two settings only. Every devis, acceptance and token stays: they are the stays'
  // records. The API key stays too (rule 24).
  ctx.data({
    tables: [...requestStore.TABLES, quoteMail.TABLE],
    describe: () => {
      const { requireTermsAcceptance, lastSeenPluginVersion } = settings.termsSettings();
      const lines = [];
      if (!requireTermsAcceptance) lines.push({ label: ERASED_LABELS.requireTermsAcceptance, count: 1 });
      if (lastSeenPluginVersion) lines.push({ label: ERASED_LABELS.lastSeenPluginVersion, count: 1 });
      if (settings.proofEnforcedSince()) lines.push({ label: ERASED_LABELS.proofEnforcedSince, count: 1 });
      return lines;
    },
  });
}

module.exports = { id, register };
