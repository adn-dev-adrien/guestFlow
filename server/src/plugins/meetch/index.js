/**
 * Assurance annulation Meetch — module per specs/plugins/meetch-cancellation-insurance.md.
 *
 * Meetch prices the cancellation insurance through the core's quote post-processor (the guest pays Meetch's premium) and
 * subscribes the insured stays once their payment is received and reconciled with the bank. Its presence is what offers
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
const { emailContextProvider } = require('./emailContext');
const { createCommissions } = require('./commissions');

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
        otherInsurancePlugin: () => sdk.coreModule('quotePostProcessors').anotherLive(id),
      });
    }
    return built;
  };

  // Rules 8-12 — the insurance unit price of a quote, and the offer the site shows before the dates.
  // The core prices with the first LIVE processor: next to a live Neat, whichever registered first wins.
  ctx.quotePostProcessor(createInsuranceProcessor({ settings: store, cacheModel: subscriptions, buildClient: buildMeetchClient }));

  ctx.emailContext(emailContextProvider(ctx.db, store));

  // Rule 39 — the commission of each policy, booked by the accounting export.
  ctx.journalEntries((window) => createCommissions(ctx.db).journal(window), { kinds: ['insuranceCommission'] });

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
    tables: ['meetch_subscriptions', 'meetch_price_cache', 'meetch_reminders', 'meetch_commissions'],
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
        if (store.isConfigured()) lines.push({ label: 'la connexion Meetch (clé, produit)', count: 1 });
        const open = count("status IN ('pending', 'failed')");
        if (open > 0) lines.push({ label: `${plural(open, 'souscription', 'souscriptions')} en attente ou en échec`, count: open });
        const cached = db.prepare('SELECT COUNT(*) AS n FROM meetch_price_cache').get().n;
        if (cached > 0) lines.push({ label: 'le cache des primes', count: cached });
        const booked = hasTable(db, 'meetch_commissions') ? db.prepare('SELECT COUNT(*) AS n FROM meetch_commissions').get().n : 0;
        if (booked > 0) {
          lines.push({ label: `${plural(booked, 'écriture', 'écritures')} de commission, retirées de l’export comptable`, count: booked, warning: true });
        }
      } else if (store.isConfigured()) {
        lines.push({ label: 'la connexion Meetch (clé, produit)', count: 1 });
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
