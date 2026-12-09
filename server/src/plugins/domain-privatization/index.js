/**
 * Privatisation du domaine (specs/reservations/domain-privatization.md): one fiche for the whole domain — every property and resource closed to
 * others for the event, the party placed property by property, extra beds, and a tourist tax computed property by property.
 */

const { MIGRATIONS, TABLES } = require('./migrations');
const { SETTING_KEYS, scheduleSettings, extraBedPrice } = require('./settings');
const { createModel } = require('./privatizationModel');
const { createComposer } = require('./pricing');
const { createController } = require('./privatizationController');
const { createDisplay } = require('./display');
const { createStaySave } = require('./save');
const { createConversion } = require('./conversion');
const { buildRouter } = require('./routes');
const { createHolds } = require('./holds');
const { ensureFeeOption } = require('./feeOption');
const { createAvailabilityPreview } = require('./availabilityPreview');

const id = 'domain-privatization';

function register(ctx) {
  ctx.migrations(MIGRATIONS);
  ctx.settings.declare(SETTING_KEYS);
  // Multi-property-stays rule 13 — the « Forfait privatisation » option is created ONCE: by the install, or by the first boot or activation after an upgrade from a
  // database that never had it (found by its tag, archived or not, so never twice). That creation is recorded, so an option the operator deleted, or whose tag they
  // removed, is never recreated behind their back.
  const ensureFee = () => {
    if (ctx.settings.get('feeOptionRecordedAt')) return;
    ensureFeeOption(ctx.db);
    ctx.settings.set('feeOptionRecordedAt', new Date().toISOString());
  };
  ctx.onInstall(ensureFee);
  ctx.onBoot(ensureFee);
  ctx.onActivate(ensureFee);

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
  const display = createDisplay({ db: ctx.db, model: lazyModel });
  ctx.stayComposer({
    compose: composer.compose,
    displayOf: display.displayOf,
    // Rule 20 — the schedule of a privatization fiche is the plugin's, whichever property the fiche is filed under.
    scheduleOf: (db, reservationId) => (lazyModel.isPrivatization(reservationId) ? schedule() : null),
    composes: (db, reservationId) => lazyModel.isPrivatization(reservationId),
    // Multi-property-stays rule 19 — the caution of a composed stay is the sum of its properties'.
    cautionOf: display.cautionOf,
    // Rules 8, 21 — the arrival of the event: the latest default check-in of its properties (the guest app's and the gate's windows start from it).
    defaultCheckInOf: display.defaultCheckInOf,
    // Rule 1 — while the plugin is off a saved privatization keeps its stored figures: a save that would re-price it is refused with this sentence.
    unavailableMessage: 'Le module Privatisation est désactivé : cette fiche ne peut pas être modifiée.',
  });

  // Phase 4 — the save, the conversion and the fiche payload (rules 3, 5-8, 10, 17, 25); the availability of the tiles of a multi fiche (multi-property-stays rule 7).
  const conversion = createConversion({ db: ctx.db, model: lazyModel });
  const availabilityPreview = createAvailabilityPreview({ model: lazyModel, conversion });

  ctx.mount('/api/privatizations', buildRouter(createController({
    db: ctx.db, model: lazyModel, composer, availabilityPreview, extraBedPrice: () => extraBedPrice((key) => ctx.settings.get(key)),
  })));

  // Phase 3 (rules 9, 11) — every property and every hourly resource is closed to the others while the privatization is a reservation.
  const holds = createHolds({ db: ctx.db, model: lazyModel });
  ctx.stayHolds(holds.stayHolds);
  ctx.resourceHolds(holds.resourceHolds);

  const staySave = createStaySave({
    db: ctx.db, model: lazyModel, composer, availability: conversion, availabilityPreview,
  });
  ctx.staySave({
    normalize: staySave.normalize, validate: staySave.validate, persist: staySave.persist, availability: staySave.availabilityRefusal, propertyIds: staySave.propertyIds,
  });
  ctx.devisConversion(conversion);
  ctx.reservationBlock(id, staySave.block);

  // Phase 5 — rules 19, 19bis: the tourist-tax report lists one row per property, « Déclaré » kept per property row.
  ctx.touristTaxSplit(display.touristTaxSplit, { markDeclared: display.markDeclared });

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
