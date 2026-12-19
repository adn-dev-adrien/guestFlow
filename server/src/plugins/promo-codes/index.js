/**
 * Codes promo (specs/site/promo-codes.md). The operator creates a code — a percentage or an amount, from a date and time to a date and time, for stays, gift vouchers and/or bath
 * sessions — and a visitor types it on the site to pay less. The plugin judges the codes for the sellers through the core module `promoCodes` (SDK 2.78.0); it names none of them.
 */

const sdk = require('../sdk');
const { MIGRATIONS, TABLES } = require('./migrations');
const { create: createModel } = require('./model');
const { createProvider } = require('./provider');
const { createController } = require('./controller');
const { buildRouter } = require('./routes');

const id = 'promo-codes';

function register(ctx) {
  ctx.migrations([...MIGRATIONS]);

  // Built on first use: where the plugin is not installed its tables do not exist, and preparing a statement against them at register time would fail.
  let built = null;
  const api = () => {
    if (!built) {
      const { localIsoDate, localHourMinute } = sdk.coreModule('localDate');
      const clock = () => { const now = new Date(); return { today: localIsoDate(now), nowTime: localHourMinute(now) }; };
      const model = createModel(ctx.db);
      const declared = () => sdk.coreModule('promoCodes').declaredTargets();
      const provider = createProvider({ model, clock, declared });
      built = {
        model,
        provider,
        controller: createController({
          model, clock, declared, reconcile: provider.reconcile,
        }),
      };
    }
    return built;
  };
  const lazy = (name) => (req, res, next) => api().controller[name](req, res, next);

  ctx.promoCodes({
    judge: (args) => api().provider.judge(args),
    hold: (args) => api().provider.hold(args),
    confirm: (ref, subject, counted) => api().provider.confirm(ref, subject, counted),
    reclaim: (ref) => api().provider.reclaim(ref),
    release: (ref, reason) => api().provider.release(ref, reason),
    activeKinds: () => api().provider.activeKinds(),
  });

  ctx.mount('/api/plugins/promo-codes', buildRouter({
    list: lazy('list'), create: lazy('create'), update: lazy('update'), remove: lazy('remove'), uses: lazy('uses'), releaseUse: lazy('releaseUse'), generate: lazy('generate'), targets: lazy('targets'),
  }));

  // Unpaid-quote spec rule 1 — the uses held by a quote nobody paid within 72 h are given back (the seller's `stillHeld` says which), on the hourly rhythm of the vouchers' holds.
  ctx.jobs.every({
    name: 'holds-release', intervalMs: 60 * 60 * 1000, bootDelayMs: 280 * 1000, run: async () => { api().provider.reconcile(); },
  });

  ctx.data({
    tables: [...TABLES],
    purge: () => { built = null; },
    describe: (db) => {
      const n = db.prepare('SELECT COUNT(*) AS n FROM promo_codes').get().n;
      return n ? [{ label: n > 1 ? `${n} codes promo` : '1 code promo', count: n }] : [];
    },
  });
}

module.exports = { id, register };
