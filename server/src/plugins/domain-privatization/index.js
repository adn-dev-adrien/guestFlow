/**
 * Privatisation du domaine (specs/reservations/domain-privatization.md): one fiche for the whole domain — every property and resource closed to
 * others for the event, the party placed property by property, extra beds, and a tourist tax computed property by property.
 */

const { MIGRATIONS, TABLES } = require('./migrations');
const { SETTING_KEYS, scheduleSettings } = require('./settings');
const { createModel } = require('./privatizationModel');
const { createComposer } = require('./pricing');
const { createController } = require('./privatizationController');
const { createStaySave } = require('./save');
const { createConversion } = require('./conversion');
const { buildRouter } = require('./routes');

const id = 'domain-privatization';

function register(ctx) {
  ctx.migrations(MIGRATIONS);
  ctx.settings.declare(SETTING_KEYS);

  // Built on first use: where the plugin is not installed its tables do not exist, and a statement prepared at register time would fail.
  let model = null;
  const getModel = () => {
    if (!model) model = createModel(ctx.db);
    return model;
  };
  const lazyModel = new Proxy({}, { get: (_, key) => getModel()[key] });

  const schedule = () => scheduleSettings((key) => ctx.settings.get(key));
  const composer = createComposer({
    db: ctx.db,
    model: lazyModel,
    schedule,
  });

  // Rules 13-18, 20 — the core's pipeline prices the fiche from what this composes; a stay it does not recognise is left to the engine.
  ctx.stayComposer({
    compose: composer.compose,
    // Rule 20 — the schedule of a privatization fiche is the plugin's, whichever property the fiche is filed under.
    scheduleOf: (db, reservationId) => (lazyModel.isPrivatization(reservationId) ? schedule() : null),
    composes: (db, reservationId) => lazyModel.isPrivatization(reservationId),
  });

  ctx.mount('/api/privatizations', buildRouter(createController({ db: ctx.db, model: lazyModel, composer })));

  // Phase 4 — the save, the conversion and the fiche payload (rules 3, 5-8, 10, 17, 25).
  const staySave = createStaySave({ model: lazyModel, composer });
  ctx.staySave({ normalize: staySave.normalize, validate: staySave.validate, persist: staySave.persist });
  ctx.devisConversion(createConversion({ db: ctx.db, model: lazyModel }));
  ctx.reservationBlock(id, staySave.block);

  ctx.data({
    tables: TABLES,
    purge: () => { model = null; },
    describe: (db) => {
      const n = db.prepare('SELECT COUNT(*) AS n FROM privatizations').get().n;
      return n > 0 ? [{ label: n > 1 ? `${n} privatisations du domaine` : '1 privatisation du domaine', count: n }] : [];
    },
  });
}

module.exports = { id, register };
