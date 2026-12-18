/**
 * Assurance annulation Meetch — module per specs/plugins/meetch-cancellation-insurance.md.
 *
 * Meetch prices the cancellation insurance through the core's quote post-processor (Meetch's premium + the operator's
 * resale margin) and subscribes the insured stays once their first payment is received. Its presence is what offers
 * the insurance at all; the insurance lines already on stays are core data and stay.
 */

const sdk = require('../sdk');
const { DECLARED, createSettingsStore } = require('./settingsStore');
const { MIGRATIONS, hasTable } = require('./migrations');
const { buildModel } = require('./subscriptionsModel');
const { createMeetchController } = require('./controller');
const { buildRouter } = require('./routes');
const { buildMeetchClient } = require('./client');
const { createInsuranceProcessor } = require('./pricing');

const id = 'meetch';

const plural = (n, one, many) => (n > 1 ? `${n} ${many}` : `1 ${one}`);

function register(ctx) {
  ctx.migrations(MIGRATIONS);
  ctx.settings.declare(DECLARED);
  const store = createSettingsStore({ settings: ctx.settings });
  // Rule 3 — nothing is priced nor subscribed without the connection.
  ctx.setupStatus(() => {
    const cfg = store.config();
    return cfg.apiKey && cfg.productId ? null : 'identifiants manquants';
  });

  // Built on first use: the tables exist only once the plugin is installed, and a purge drops them.
  let model = null;
  const subscriptions = () => {
    if (!model) model = buildModel(ctx.db);
    return model;
  };
  let built = null;
  // Outlives `built`: a purge drops the controller, never the lock of a pass still running.
  const passLock = { held: false };
  const controller = () => {
    if (!built) {
      built = createMeetchController({
        db: ctx.db,
        settingsModel: store,
        model: subscriptions(),
        pushService: sdk.coreModule('pushService'),
        logger: { log: ctx.log.info, warn: ctx.log.warn, error: ctx.log.error },
        pluginActive: ctx.isLive,
        passLock,
        otherInsurancePlugin: () => !processorDeclared,
      });
    }
    return built;
  };

  // Rules 8-12 — the insurance unit price of a quote, and the offer the site shows before the dates.
  // The core keeps one processor: with another insurance plugin live (Neat), Meetch still registers its card and its
  // routes, never prices, and the card says so.
  let processorDeclared = true;
  try {
    ctx.quotePostProcessor(createInsuranceProcessor({ settings: store, cacheModel: subscriptions, buildClient: buildMeetchClient }));
  } catch (err) {
    processorDeclared = false;
    ctx.log.warn(`[meetch] ${err.message}`);
  }

  ctx.pushChannel({ key: 'meetch', label: 'Souscriptions Meetch' });
  ctx.mount('/api/meetch', buildRouter(controller));
  ctx.reservationBlock('meetch', (reservation) => controller().buildFicheBlock(reservation));

  // Rule 13 — the pass: every 5 minutes, and right after the core reports a stay that may now qualify.
  ctx.jobs.every({
    name: 'subscription-pass',
    intervalMs: 5 * 60 * 1000,
    bootDelayMs: 150 * 1000,
    run: () => controller().runPass('cron'),
  });
  ctx.events.on('reservation.created', () => controller().kickPass('reservation-create'));
  ctx.events.on('reservation.updated', () => controller().kickPass('reservation-update'));
  ctx.events.on('reservation.paid', () => controller().kickPass('payment'));

  // Rule 25 — warn, then erase: active subscriptions live on at Meetch.
  ctx.data({
    tables: ['meetch_subscriptions', 'meetch_price_cache'],
    describe: (db) => {
      const lines = [];
      if (hasTable(db, 'meetch_subscriptions')) {
        const count = (where) => db.prepare(`SELECT COUNT(*) AS n FROM meetch_subscriptions WHERE ${where}`).get().n;
        const active = count("status = 'active'");
        if (active > 0) {
          lines.push({
            label: `${plural(active, 'souscription active', 'souscriptions actives')}, toujours en vigueur chez Meetch`,
            count: active,
            warning: true,
          });
        }
        if (store.isConfigured()) lines.push({ label: 'la connexion Meetch (clé, produit, marge)', count: 1 });
        const open = count("status IN ('pending', 'failed')");
        if (open > 0) lines.push({ label: `${plural(open, 'souscription', 'souscriptions')} en attente ou en échec`, count: open });
        const cached = db.prepare('SELECT COUNT(*) AS n FROM meetch_price_cache').get().n;
        if (cached > 0) lines.push({ label: 'le cache des primes', count: cached });
      } else if (store.isConfigured()) {
        lines.push({ label: 'la connexion Meetch (clé, produit, marge)', count: 1 });
      }
      return lines;
    },
    purge: () => {
      model = null;
      built = null;
    },
  });
}

module.exports = { id, register };
