// FIRST, before anything reads the clock: the schedulers compare operator-entered wall-clock times
// (a 16:00 check-in, the 08:00 e-mail pass) against this process's LOCAL time, so the process must
// run in the accommodations' zone — the production host's clock is UTC (specs/hosting/server-timezone.md).
const { applyServerTimezone } = require('./shared/serverTimezone');
const serverTimezone = applyServerTimezone().timezone;

// Before any module that prepares a statement at load time (specs/tech/architecture-boundaries.md rule 8).
require('./db/bootstrap').bootstrap(require('./database'));

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const path = require('path');
const fs = require('fs');
const session = require('express-session');
const { startScheduledTasks } = require('./scheduledTasks');
const { loadLocalEnv, getOrCreateSecret } = require('./domains/settings/utils/localEnv');
const requireAuth = require('./middleware/requireAuth');
const enforceRoleAccess = require('./middleware/enforceRoleAccess');
const { enforceSubscription } = require('./middleware/enforceSubscription');
const { apiLimiter, loginLimiter } = require('./middleware/rateLimiters');
const {
  shouldEnforceHttps,
  listenerUsesTls,
  buildHelmetOptions,
  buildSessionCookieOptions,
  PERMISSIONS_POLICY_VALUE,
} = require('./domains/settings/utils/securityConfig');
const { buildServer } = require('./domains/settings/utils/httpsBootstrap');

loadLocalEnv();
const SqliteStore = require('better-sqlite3-session-store')(session);
const db = require('./database');
// specs/plugins/plugins-phase-1-sdk.md — plugin modules declare their routes, tables, jobs and handlers here;
// a module that throws is marked failed and the boot goes on (rule 4).
const pluginLoader = require('./plugins/loader');
// specs/plugins/plugins-phase-4-registry.md rules 14, 17, 19 — a release loads each installed plugin from its
// package; a development tree registers the source folders.
const pluginHost = require('./plugins/host');
// specs/guest-app/guest-app-studio-subject-interface.md rule 1 — the lodging is a subject of the core, registered like a plugin's.
require('./plugins/sdk/studioSubjects').registerCore(require('./studio/lodgingSubject').createLodgingSubject({ db: () => db }));
pluginHost.boot({
  db,
  loader: pluginLoader,
  registry: require('./plugins/sdk/registry'),
  model: require('./domains/settings/models/pluginsModel'),
  catalogue: require('./plugins/hostSupport/plugins').PLUGIN_CATALOG,
});

function logErrorMarker(message) {
  const timestamp = new Date().toISOString();
  console.error(`[GuestFlow][${timestamp}][pid:${process.pid}] ${message}`);
}

logErrorMarker(`=== SERVER BOOT START === (timezone ${serverTimezone}, local time ${new Date().toString()})`);

try {
  require('./db/testOnlyKeys').assertNoTestOnlyKey(process.env);
} catch (err) {
  logErrorMarker(`Boot failed: ${err.message}`);
  process.exit(1);
}

const commitSha = String(
  process.env.APP_COMMIT_SHA
    || process.env.COMMIT_SHA
    || process.env.GITHUB_SHA
    || ''
).trim();
const commitShaShort = commitSha ? commitSha.slice(0, 7) : null;

const app = express();
// `trust proxy` MUST match the real deployment. X-Forwarded-For is believed only when TRUST_PROXY_HOPS
// is set to the exact number of trusted hops (Caddy in front: 1) — unset, no hop is trusted, so a direct
// caller cannot spoof its address past the IP rate limiters (specs/site/public-online-payment.md §7). With
// GUESTFLOW_PROXY_SECRET also set, forwarded headers count only on requests carrying Caddy's secret;
// hops without that secret are spoofable by whoever reaches this port directly (boot warning below).
const proxyTrust = require('./domains/settings/utils/proxySecret').proxyTrust();
if (proxyTrust.warning) console.warn(`[security] ${proxyTrust.warning}`);
app.set('trust proxy', proxyTrust.hops);
// Behind the hosting's proxy, forwarded headers count only when Caddy's secret header comes with them
// (specs/hosting/hosting-h1-fleet-runtime.md rule 21). Unset: nothing changes.
app.use(require('./domains/settings/utils/proxySecret').proxySecretGuard(process.env.GUESTFLOW_PROXY_SECRET));

// HTTP security headers + a CSP tuned for the SPA (MUI/emotion inject inline styles; CRA is built
// with INLINE_RUNTIME_CHUNK=false so script-src can stay 'self').
//
// Two independent switches drive the policy (see utils/securityConfig.js + the regression test
// alongside it for the full rule table). Conflating them in earlier code is exactly what broke the
// first Raspberry Pi deploy (`NODE_ENV=production` without TLS at the edge → Safari upgraded every
// asset URL to https:// → "Une erreur TLS a provoqué l'échec de la connexion sécurisée"):
//   NODE_ENV=production   → run as prod (full CSP, JSON errors, prod-only branches elsewhere)
//   HTTPS_ENABLED=true    → the network edge actually serves HTTPS → enable HSTS + CSP's
//                            upgrade-insecure-requests + Secure cookies.
// HTTPS_ENABLED must be explicitly turned on once TLS is in front of the app; leaving it off on a
// prod deploy is safe (the app stays usable over plain HTTP).
const isProduction = process.env.NODE_ENV === 'production';
const httpsEnabled = shouldEnforceHttps(process.env);
app.use(helmet(buildHelmetOptions({ isProduction, httpsEnabled })));

// Helmet doesn't ship Permissions-Policy (it's a newer header that superseded Feature-Policy).
// We set it ourselves: deny camera/mic/geoloc/payment/etc. to every origin. The app doesn't
// use any of these and the header tells the browser to refuse them even if a future XSS or
// embedded iframe ever asks. Spotted in the 2026-06-01 security audit (finding L1).
app.use((req, res, next) => {
  res.setHeader('Permissions-Policy', PERMISSIONS_POLICY_VALUE);
  next();
});

// Strict CORS allowlist with credentials (session cookie). Cross-origin only matters in dev
// (client :3000 → API :4000); prod is same-origin. Configure prod origins via CORS_ORIGINS.
const allowedOrigins = (process.env.CORS_ORIGINS || 'http://localhost:3000')
  .split(',').map((s) => s.trim()).filter(Boolean);
app.use(cors({ origin: allowedOrigins, credentials: true }));
// Explicit JSON body size cap. Default Express limit is 100 KB which is plenty for our CRUD
// payloads (the biggest user-driven object is a reservation with options + notes, well under
// 50 KB). Pinning the limit ourselves keeps a runaway client (or an attacker who got past
// auth) from eating the Pi's RAM via a multi-MB body. 256 KB leaves headroom for future
// growth without inviting abuse. Spotted in the 2026-06-01 security audit (finding M1).
// Capture the raw request bytes so a plugin's webhook (Qonto) can verify its HMAC signature against the
// exact payload (the parsed body can't be re-serialised byte-for-byte). specs/site/public-online-payment.md §3bis.
app.use(express.json({
  limit: '256kb',
  verify: (req, _res, buf) => { req.rawBody = buf; },
}));

// Server-side sessions persisted in SQLite (survive restarts). Cookie is httpOnly + sameSite + Secure
// when HTTPS is actually available — a Secure cookie over plain HTTP is silently dropped by the
// browser, which would make every login round-trip fail without an obvious error.
app.use(session({
  store: new SqliteStore({ client: db, expired: { clear: true, intervalMs: 15 * 60 * 1000 } }),
  secret: getOrCreateSecret('GUESTFLOW_SESSION_SECRET', 32),
  name: 'guestflow.sid',
  resave: false,
  saveUninitialized: false,
  rolling: true, // sliding 30-day expiration
  cookie: buildSessionCookieOptions({ httpsEnabled }),
}));

// One-time, idempotent: encrypt any legacy cleartext Google credentials at rest.
try {
  require('./domains/settings/models/settingsModel').migrateEncryption();
} catch (err) {
  logErrorMarker(`Encryption migration failed: ${err.message}`);
}

// specs/payments/deposit-blocks-the-dates.md rules 20 and 25 — every boot, idempotent: an open devis whose columns disagree with its
// read (an acompte left inside the D23 window, a solde date before a delay change, no validity date) is re-stored.
if (process.env.SKIP_MIGRATIONS !== 'true') {
  // specs/devis/devis-extras-parity-and-price-lock.md rule 23 (D-L2-7) — a devis is direct and nothing else: every row stored on another
  // channel is written as `direct` with the price columns the engine reads, once (idempotent), before the schedule re-store below.
  try {
    const normalized = require('./domains/devis/models/devisModel').normalizeLegacyChannels();
    if (normalized.length > 0) console.log(`[migration:devis-direct-channel] ${normalized.length} devis normalized to direct (${normalized.join(', ')})`);
  } catch (err) {
    logErrorMarker(`Devis channel normalization failed: ${err.message}`);
  }
  try {
    const restored = require('./domains/devis/models/devisModel').restoreSinglePayments();
    if (restored.length > 0) console.log(`[migration:devis-single-payment] ${restored.length} devis re-stored to their read (${restored.join(', ')})`);
  } catch (err) {
    logErrorMarker(`Devis single-payment re-store failed: ${err.message}`);
  }
  // specs/payments/mixed-method-payments.md rule 48 (audit R34-DB-L1) — every boot, idempotent: a split payment whose target was taken
  // back by a release that knew nothing of settlements (a rollback, then a roll-forward) is dropped, the aggregates refreshed.
  try {
    const dropped = require('./domains/payments/models/paymentSettlementsModel').syncAll();
    if (dropped > 0) console.log(`[migration:payment-settlements] ${dropped} split payment(s) dropped: their payment was taken back`);
  } catch (err) {
    logErrorMarker(`Payment settlements sync failed: ${err.message}`);
  }
}

// specs/pricing/pricing-components.md rule 78 — once, after the models can load: the refunds each requalification avoir netted.
if (process.env.SKIP_MIGRATIONS !== 'true') {
  try {
    const nettings = require('./domains/pricing/models/pricingLinesMigration').backfillRefundNettings(db);
    if (nettings > 0) console.log(`[migration:refund-nettings] ${nettings} netting(s) recorded`);
  } catch (err) {
    logErrorMarker(`Refund nettings backfill failed: ${err.message}`);
  }
}

// Self-update rule 31, pricing-components rule 85 (end review R1-2) — the true lines (T10) wait until the update helper has verified this
// release: until then a rollback lands on a database the previous release runs unchanged. Checked now, then every 3 s until it ran.
if (process.env.SKIP_MIGRATIONS !== 'true') {
  const { runTrueLinesWhenVerified } = require('./migrations/pricingSalesMigration');
  const settleTrueLines = () => {
    try {
      const outcome = runTrueLinesWhenVerified(db);
      if (outcome.state === 'ran') console.log(`[migration:true-lines] ${outcome.tables} table(s) keyed by line, schema floor raised (update verified)`);
      return outcome.state !== 'awaiting';
    } catch (err) {
      logErrorMarker(`True lines migration failed: ${err.message}`);
      return true;
    }
  };
  if (!settleTrueLines()) {
    console.log('[migration:true-lines] waiting for the update to be verified');
    const timer = setInterval(() => { if (settleTrueLines()) clearInterval(timer); }, 3000);
    if (typeof timer.unref === 'function') timer.unref();
  }
}

// Rule 36 — once the guest app's table exists: the order each line came from, where a line names exactly one.
if (process.env.SKIP_MIGRATIONS !== 'true') {
  try {
    const orderRefs = require('./migrations/pricingSalesMigration').backfillOrderRefsOnce(db);
    if (orderRefs > 0) console.log(`[migration:order-refs] ${orderRefs} line(s) linked to their order`);
  } catch (err) {
    logErrorMarker(`Order refs backfill failed: ${err.message}`);
  }
}

// specs/platforms/platform-host-statement-and-commission-vat.md rule 4 — once, after the engine can load: the brut of every platform stay becomes the
// host amount of the statement (tourist tax out of it), so that every stored price, schedule, tax and entry stays to the cent.
if (process.env.SKIP_MIGRATIONS !== 'true') {
  try {
    const name = 'platform_host_statement_brut_v1';
    if (!db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(name)) {
      const { runHostStatementBrutMigration, reversedTaxOfStoredStay, frozenAtZeroOfStoredStay } = require('./migrations/hostStatementBrutMigration');
      const migrated = db.transaction(() => {
        const { migrated: ids } = runHostStatementBrutMigration(db, { reversedTaxOf: reversedTaxOfStoredStay(db), frozenAtZero: frozenAtZeroOfStoredStay(db) });
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(name);
        return ids;
      })();
      console.log(`[migration:platform-host-statement] re-based the brut of ${migrated.length} platform stay(s) on the host amount`);
      // Their stored sale figures were computed on the old brut: written again, so that a sale on them reads them as stored.
      const { backfillSaleFigures } = require('./migrations/pricingStoredFiguresMigration');
      if (migrated.length > 0) backfillSaleFigures(db, { force: true, ids: migrated });
    }
  } catch (err) {
    // The new semantics on old data would misprice every platform stay: the server does not start (the transaction rolled back).
    logErrorMarker(`Platform host statement brut migration failed: ${err.message}`);
    throw err;
  }
}

// Rule 8 — once, after the controller can load: the extra guests and the tax each live stay's sale reads as stored.
if (process.env.SKIP_MIGRATIONS !== 'true') {
  try {
    const { written, refused } = require('./migrations/pricingStoredFiguresMigration').backfillSaleFiguresOnce(db);
    if (written.length > 0 || refused.length > 0) {
      console.log(`[migration:stored-sale-figures] ${written.length} stay(s) recorded; ${refused.length} left to the units (${refused.join(', ') || 'none'})`);
    }
  } catch (err) {
    logErrorMarker(`Stored sale figures backfill failed: ${err.message}`);
  }
}

// Rule 74 — the stay-level allocation of every paid bucket no per-line truth describes (needs the platform's tax mode).
if (process.env.SKIP_MIGRATIONS !== 'true') {
  try {
    const stayLevel = require('./domains/pricing/models/pricingLinesMigration').backfillStayLevelAllocations(db);
    if (stayLevel > 0) console.log(`[migration:stay-level-allocations] ${stayLevel} allocation(s) recorded`);
  } catch (err) {
    logErrorMarker(`Stay-level allocations backfill failed: ${err.message}`);
  }
}

// accounting-books-the-money-collected rule 29 — once: the tax a paid solde that grew after its payment froze is the tax its entry booked, so the catch-up of the
// tourist-tax fall writes nothing on a stay that was already right and the exported month does not move.
if (process.env.SKIP_MIGRATIONS !== 'true') {
  try {
    const name = 'solde_tax_recapture_v1';
    if (!db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(name)) {
      const { runSoldeTaxRecaptureMigration } = require('./migrations/soldeTaxRecaptureMigration');
      const migrated = db.transaction(() => {
        const { migrated: ids } = runSoldeTaxRecaptureMigration(db);
        db.prepare('INSERT INTO migrations (name) VALUES (?)').run(name);
        return ids;
      })();
      if (migrated.length > 0) console.log(`[migration:solde-tax-recapture] ${migrated.length} paid solde(s) keep the tax their entry booked`);
    }
  } catch (err) {
    logErrorMarker(`Solde tax recapture failed: ${err.message}`);
  }
}

// VAPID keypair for Web Push (specs/guest-app/pwa-push-notifications.md). Auto-generated + persisted to
// server/.env.local on first boot; the private key configures web-push, the public key is exposed
// to the client for the push subscription. Never logged.
require('./domains/emails/utils/vapid').ensureVapid(require('./domains/settings/models/settingsModel').read());

// Serve uploads (public static images). Property documents live outside this root and go through the
// authenticated /api/properties/:id/documents/:docId/file instead.
try {
  const moved = require('./domains/catalogue/utils/propertyDocumentFiles').moveLegacyDocumentsToPrivate(db);
  if (moved > 0) console.log(`[migration:documents-private] ${moved} document(s) de logement déplacé(s) hors de /uploads`);
} catch (err) {
  logErrorMarker(`Documents privacy migration failed: ${err.message}`);
}
app.use('/uploads', express.static(require('./db/instancePaths').uploadsDir()));

// specs/plugins/plugins-phase-4-registry.md rule 18 — the client bundle of each loaded plugin, immutable, and
// the list the browser imports before rendering. Outside /api and its guards: the bundles hold no
// data, and the list is read before the login so a signed-in session never needs a reload.
app.get('/plugin-assets/entries.json', (req, res) => res.set('Cache-Control', 'no-store').json(pluginHost.clientEntries()));
app.use('/plugin-assets/:id/:key', pluginHost.assetsMiddleware(express));

// Public API (specs/site/public-api.md) — `/public/v1/*`, a SEPARATE tree from the internal `/api/*`
// admin API: it never passes through the `/api` session guard below, so that guard can neither
// expose nor block it. Every prefix belongs to a plugin module, each with its own key: the WordPress
// site's (website-booking) and the Sowel connector's (gate-access, /public/v1/gate). Each answers 404
// PLUGIN_INACTIVE while its plugin is off (specs/plugins/plugins-phase-0-foundation.md rule 15): the
// WordPress site then shows its "unavailable" state, and Sowel stops receiving keys.
pluginLoader.mountPublic(app);
// No tree catches /public/v1 any more: a path no plugin owns gets a JSON 404, never the SPA.
app.use('/public/v1', (req, res) => require('./middleware/publicHttp').publicTreeNotFound(req, res));
// Same for /connector (signed machine-to-machine connectors, specs/accounting/accounting-receipts-connector.md rule 2).
app.use('/connector', (req, res) => require('./middleware/publicHttp').publicTreeNotFound(req, res));

// Guest email preferences (specs/emails/guest-email-sequence.md §4.3) — the unsubscribe link of the season
// emails. Public by nature (a guest opens it from an email): no session, no API key, own limiter.
app.use('/preferences', require('./domains/emails/routes/emailPreferences'));

// Global API rate limit (per IP), except the public iCal export feed (polled by external services).
app.use('/api', (req, res, next) => {
  if (req.method === 'GET' && /^\/ical\/export\//.test(req.path)) return next();
  return apiLimiter(req, res, next);
});

// A write under /api must come from GuestFlow's own pages (specs/plugins/plugins-phase-4-registry.md rule 31):
// a cross-site form or script cannot ride an administrator's session. Plugin webhooks are exempt. Off
// only with GUESTFLOW_DEV=1, which the development scripts alone set: the Vite proxy rewrites the host.
const enforceSameOrigin = process.env.GUESTFLOW_DEV !== '1';
console.log(`[boot] same-origin writes: ${enforceSameOrigin ? 'on' : 'off (GUESTFLOW_DEV=1)'}`);
app.use('/api', require('./middleware/sameOriginWrites').createSameOriginWrites({
  allowedOrigins,
  isExempt: (req) => !enforceSameOrigin || pluginLoader.isWebhook(req.method, req.path),
}));

// Stricter brute-force limit on the login route.
app.use('/api/auth/login', loginLimiter);

// A support session lives only while its access is open, cannot touch the account it borrows, and
// leaves a trace of every write (specs/hosting/hosting-h2-account-security.md rules 14-16). Before every
// /api router, the auth routes included.
app.use('/api', require('./middleware/supportAudit').createSupportAudit({
  controller: require('./domains/settings/utils/accountSecurityServices').supportAccess,
  // specs/plugins/plugin-operator-provisioning.md rule 30 — the hidden plugin lifecycle is not the audit's to answer.
  isHidden: require('./middleware/requireSelfManagedPlugins').isHidden,
}));

// Auth routes are public (login/me) or session-checked in the controller (logout/change-password),
// so they are mounted OUTSIDE the auth guard below.
app.use('/api/auth', require('./domains/settings/routes/auth'));

// Fail-closed guard: every other /api route requires a full (non-restricted) session, except the
// public iCal export feed and the version probe.
app.use('/api', (req, res, next) => {
  if (req.path === '/version') return next();
  if (req.method === 'GET' && /^\/ical\/export\//.test(req.path)) return next();
  // A plugin's webhook is a server-to-server call (no session) the plugin authenticates itself — the
  // Qonto one by its HMAC signature (specs/plugins/plugins-phase-3a-online-payment.md rule 12).
  if (pluginLoader.isWebhook(req.method, req.path)) return next();
  return requireAuth(req, res, next);
});

// Role-based access (runs after auth): the accountant and reception roles reach only their allowlists
// (core entries + those of live plugins) + self routes; every other business endpoint is admin-only.
app.use('/api', (req, res, next) => {
  if (req.path === '/version') return next();
  if (req.method === 'GET' && /^\/ical\/export\//.test(req.path)) return next();
  if (pluginLoader.isWebhook(req.method, req.path)) return next();
  if (!req.user) return next(); // requireAuth above already 401'd if no session
  return enforceRoleAccess(req, res, next);
});

// An unpaid instance is read-only (specs/hosting/control-plane-plans-and-access.md rule 14). Inert on an
// install that has no licence and is not managed by the hosting (rule 29).
app.use('/api', enforceSubscription());

// Routes
app.use('/api/clients', require('./domains/clients/routes/clients'));
app.use('/api/properties', require('./domains/catalogue/routes/properties'));
app.use('/api/options', require('./domains/catalogue/routes/options'));
app.use('/api/resources', require('./domains/catalogue/routes/resources'));
app.use('/api/reservations', require('./domains/reservations/routes/reservations'));
app.use('/api/standalone-sales', require('./domains/payments/routes/standaloneSales'));
app.use('/api/calendar', require('./domains/calendar/routes/calendar'));
app.use('/api/platforms', require('./domains/calendar/routes/platforms'));
app.use('/api/finance', require('./domains/finance/routes/finance'));
app.use('/api/public-holidays', require('./domains/calendar/routes/publicHolidays'));
app.use('/api/calendar-notes', require('./domains/calendar/routes/calendarNotes'));
app.use('/api/ical', require('./domains/calendar/routes/ical'));
app.use('/api/suggested-articles', require('./domains/emails/routes/suggestedArticles').resolved);
app.use('/api/settings/suggested-articles', require('./domains/emails/routes/suggestedArticles').settings);
app.use('/api/settings', require('./domains/settings/routes/settings'));
app.use('/api/push', require('./domains/emails/routes/push'));
app.use('/api/payments', require('./middleware/stayVersionsTrail').stayVersionsTrail());
app.use('/api/payments', require('./domains/payments/routes/payments'));
app.use('/api/translations', require('./domains/emails/routes/translations'));
app.use('/api/devis', require('./domains/devis/routes/devis'));
app.use('/api/establishment-closures', require('./domains/calendar/routes/establishmentClosures'));
app.use('/api/users', require('./domains/settings/routes/users'));
app.use('/api/accounting', require('./domains/finance/routes/accounting'));
app.use('/api/planning', require('./domains/calendar/routes/planning'));
app.use('/api/today', require('./domains/reservations/routes/today'));
app.use('/api/dashboard', require('./domains/dashboard/routes/dashboard'));
// specs/emails/email-automation.md — template library + send / preview / pending / acknowledge / history.
app.use('/api/email-templates', require('./domains/emails/routes/emailTemplates'));
app.use('/api/emails', require('./middleware/stayVersionsTrail').stayVersionsTrail());
app.use('/api/emails',          require('./domains/emails/routes/emails'));
app.use('/api/email-sequence',  require('./domains/emails/routes/emailSequence'));
// specs/plugins/plugins-phase-p-productisation.md — the wording of the guest emails as data. Admin-only.
app.use('/api/stay-texts',      require('./domains/emails/routes/stayTexts'));
app.use('/api/email-texts',     require('./domains/emails/routes/emailTexts'));
app.use('/api/email-readiness', require('./domains/emails/routes/emailReadiness'));
app.use('/api/email-mentions',  require('./domains/emails/routes/emailMentions'));
app.use('/api/onboarding',      require('./domains/settings/routes/onboarding'));
// specs/hosting/self-update-and-releases.md — version probe + self-update control. Admin-only: the role
// guard above is deny-by-default for every non-admin role, so no allowlist entry is needed.
app.use('/api/system', require('./domains/settings/routes/system'));
// specs/reservations/terms-acceptance-record.md — the CGV the operator writes and publishes. Admin-only.
app.use('/api/terms', require('./domains/settings/routes/terms'));
// specs/plugins/plugins-phase-0-foundation.md — the Plugins page. Admin-only through the same role guard.
app.use('/api/plugins', require('./domains/settings/routes/plugins'));
// specs/hosting/control-plane-plans-and-access.md — the subscription banner. Admin-only through the role guard.
app.use('/api/subscription', require('./domains/settings/routes/subscription'));
// specs/hosting/hosting-h2-account-security.md rules 12-17 — Accès du support. Admin-only through the role guard.
app.use('/api/support-access', require('./domains/settings/routes/supportAccess'));
// The routes of plugin modules (specs/plugins/plugins-phase-1-sdk.md rule 5): same URLs as before the move,
// each behind requirePlugin.
pluginLoader.mountApi(app);

// When this process started — not when the request came: the Plugins page and the E2E harness wait
// for it to change to know the restart happened (specs/plugins/plugins-phase-4-registry.md rule 13).
const PROCESS_STARTED_AT = new Date().toISOString();

app.get('/api/version', require('./domains/settings/controllers/versionController').buildVersionHandler({
  getVersion: () => require('./domains/settings/utils/appVersion').getAppVersion(),
  pluginHealth: (id) => require('./plugins/host').pluginHealth(id),
  secret: process.env.GUESTFLOW_PROXY_SECRET || null,
  env: process.env.NODE_ENV,
  commitSha,
  commitShaShort,
  startedAt: PROCESS_STARTED_AT,
}));

// Dynamic favicon: when the admin has uploaded a company logo via Settings, serve that as the
// favicon on `/favicon.ico` and `/favicon.svg`. Falls through (next()) to the static middleware
// below, which serves the bundled defaults when no logo is configured. Must be mounted BEFORE
// `express.static(clientBuildDir)` to win the route race.
const settingsModelForFavicon = require('./domains/settings/models/settingsModel');
const { uploadsDir: faviconUploadsDir } = require('./middleware/multerLogoUpload');
const { buildFaviconHandler } = require('./middleware/dynamicFavicon');
const { bodyParserRefusal, requestRefusal } = require('./domains/settings/utils/bodyParserRefusal');
const { answerBodyRefusal } = require('./middleware/publicHttp');
const dynamicFavicon = buildFaviconHandler({
  settingsModel: settingsModelForFavicon,
  uploadsDir: faviconUploadsDir,
});
// specs/plugins/plugins-phase-1-sdk.md rule 48 — the web apps plugins serve themselves (the guest app on its own host, the
// booklet studio at /studio), before the favicon and the GuestFlow client claim every remaining path.
pluginLoader.mountWebApps(app);
app.get(['/favicon.ico', '/favicon.svg'], dynamicFavicon);

// In production, serve the built React app for non-API routes.
// GUESTFLOW_CLIENT_DIR points at another build (the production-build E2E suite serves client/dist).
const clientBuildDir = process.env.GUESTFLOW_CLIENT_DIR
  ? path.resolve(process.env.GUESTFLOW_CLIENT_DIR)
  : path.join(__dirname, '..', '..', 'client', 'build');
const clientIndexPath = path.join(clientBuildDir, 'index.html');
if (fs.existsSync(clientIndexPath)) {
  app.use('/assets', require('./middleware/hashedAssets')(clientBuildDir));
  app.use(express.static(clientBuildDir));
  app.get(/^\/(?!api|uploads|plugin-assets).*/, require('./middleware/clientIndex').buildClientIndexHandler(clientIndexPath));
}

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'API route not found' });
});

// Global error handler — LAST, and four arguments (that signature is what makes it an error
// middleware). Added with express 5 (specs/tech/express-5-upgrade.md §3 rule 4): v5 forwards a REJECTED
// promise from an async handler here, where v4 let it escape as an `unhandledRejection` and left the
// request hanging with no response at all. Without this, such an error would now get express's
// default HTML handler on a JSON API.
//
// The message is deliberately NOT sent to the client: an unexpected error can carry a file path, a
// SQL fragment or a token. It is logged server-side and the caller gets a stable, opaque shape.
// eslint-disable-next-line no-unused-vars -- `next` is required for express to see this as an error handler
app.use((err, req, res, next) => {
  // A body the JSON parser refuses is the caller's mistake, not a crash: a 400 that says so, not an
  // « Erreur interne » logged as unhandled (specs/tech/express-5-upgrade.md rules 7, 9). The same for a wrong JSON type
  // nothing refused first (specs/hosting/hosting-h2-account-security.md rule 68): it runs after every route's own check.
  const refusal = bodyParserRefusal(err) || requestRefusal(err);
  if (refusal && !res.headersSent) return answerBodyRefusal(req, res, refusal);
  console.error(`[unhandled] ${req.method} ${req.originalUrl}`, err);
  if (res.headersSent) return;
  res.status(err && Number.isInteger(err.status) && err.status >= 400 && err.status < 600 ? err.status : 500)
    .json({ error: 'Erreur interne du serveur' });
});

const PORT = process.env.PORT || 4000;
// Picks plain HTTP or HTTPS based on HTTPS_ENABLED. When HTTPS is on but the cert/key are
// missing, `buildServer` throws — better to refuse to boot than to silently downgrade and leak
// a Secure session cookie over plain transport. See utils/httpsBootstrap.js for the rules.
let serverHandle;
let serverProtocol = 'http';
try {
  // Behind the hosting's proxy (specs/hosting/hosting-h1-fleet-runtime.md H-D2) TLS ends at Caddy: the
  // headers and cookies stay HTTPS-grade, the listener is plain HTTP on 127.0.0.1.
  const built = buildServer({ httpsEnabled: listenerUsesTls(process.env), app });
  serverHandle = built.server;
  serverProtocol = built.protocol;
} catch (err) {
  logErrorMarker(`Boot failed: ${err.message}`);
  process.exit(1);
}
// A hosted instance only answers its proxy (GUESTFLOW_LISTEN_HOST=127.0.0.1); unset, every interface.
const listenArgs = process.env.GUESTFLOW_LISTEN_HOST ? [PORT, process.env.GUESTFLOW_LISTEN_HOST] : [PORT];
const server = serverHandle.listen(...listenArgs, () => {
  // Single boot banner — env, address, DB path. The only line a healthy steady-state boot prints
  // unless a migration / seed actually changed something. Goes to stdout (regular logs); the
  // BOOT START / BOOT COMPLETE markers stay on stderr via logErrorMarker for ops grep.
  const env = process.env.NODE_ENV || 'development';
  const commitSuffix = commitShaShort ? `, commit=${commitShaShort}` : '';
  console.log(`[boot] GuestFlow API on ${serverProtocol}://localhost:${PORT} (NODE_ENV=${env}, DB=${db.dbPath}${commitSuffix})`);
  logErrorMarker(`=== SERVER BOOT COMPLETE (${serverProtocol}, port ${PORT}) ===`);

  // specs/hosting/self-update-and-releases.md §3.E rule 30 — stamp which version actually came up (the swap
  // helper reads this back to prove the update took effect), close out a finished update and prune
  // old releases. Must run before the scheduled tasks so the first version check sees clean state.
  require('./domains/settings/controllers/systemController').initOnBoot();

  try {
    const owed = require('./domains/payments/models/paymentLinksModel').listOwedDeactivations();
    if (owed.length) {
      console.warn(`[payments] ${owed.length} payment link(s) can still be paid at the provider and should not be: stay missing, cancelled or set aside, validity over, or deactivation owed (links ${owed.map((l) => `${l.id}->${l.reservationId}`).join(', ')}): the payment poll deactivates them while the provider is connected, and the home's « À traiter » lists them until then.`);
    }
  } catch { /* no payment_links table: nothing to report */ }

  // Start scheduled tasks (like iCal auto-sync)
  startScheduledTasks();
  pluginLoader.startJobs();
  pluginLoader.runPendingInstallHooks(require('./domains/settings/models/pluginsModel')).catch((err) => console.error('[plugins] pending install hooks:', err && err.message ? err.message : err));
  // Rule 9 — the registry index at boot, then every 6 hours; rule 16 — the expired rollback copies.
  pluginHost.startBackground({ model: require('./domains/settings/models/pluginsModel'), ids: require('./plugins/hostSupport/plugins').PLUGIN_IDS });
});

function shutdown(signal) {
  logErrorMarker(`=== SERVER SHUTDOWN (${signal}) ===`);
  console.log(`Received ${signal}, shutting down GuestFlow API...`);
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('uncaughtException', (error) => {
  logErrorMarker(`UNCAUGHT EXCEPTION: ${error?.message || error}`);
  console.error(error);
});

process.on('unhandledRejection', (reason) => {
  logErrorMarker(`UNHANDLED REJECTION: ${reason?.message || reason}`);
  console.error(reason);
});

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
