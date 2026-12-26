// specs/pricing/closures-absences-split.md rule 19 — the core words only the nights; each live plugin adds its own lines, purposes and group titles.
// Also proves specs/pricing/hourly-absences.md rule 17 and specs/gift-vouchers/gift-voucher-campaigns.md rule 69 (the plugins own their words).
// With every plugin on the screen reads as before, word for word and in the same order; with none there is no plugin word and no « Absences ».
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const { optionalPlugin, skipWithout } = require('../plugins/sdk/testing');

const registry = require('../plugins/sdk/registry');
const port = require('../domains/calendar/ports/absenceImpact');
const { composeWording } = require('../domains/calendar/utils/closuresWording');
const { buildController } = require('../domains/calendar/controllers/operatorAbsencesController');

require('../plugins/sdk/coreServices');
const hourly = optionalPlugin(() => require('../plugins/hourly-resources/absenceWording'));
const shop = optionalPlugin(() => require('../plugins/guest-app/absenceWording'));
const vouchers = optionalPlugin(() => require('../plugins/gift-vouchers/absenceWording'));

const wordingOf = (plugins) => {
  registry.reset();
  registry.configure({ isActive: (id) => plugins.some((p) => p.id === id), allows: () => true });
  // Declared out of order on purpose: the plugins' own `order` places the lines.
  plugins.forEach(({ id, wording, impact }) => {
    const record = registry.ensure(id);
    record.absenceWording = wording;
    if (impact) record.absenceImpact = () => ({});
  });
  return composeWording(port.wording());
};

test.afterEach(() => registry.reset());

test('no plugin — the nights only, no plugin word, no « Absences »', () => {
  assert.deepEqual(wordingOf([]), {
    closures: {
      stops: ['Réservation des nuits : site, plateformes et iCal', 'Nuits retirées du taux d’occupation'],
      goes: ['Refusée s’il existe déjà une réservation sur ces dates'],
    },
    absences: null,
  });
  assert.doesNotMatch(JSON.stringify(wordingOf([])), /séance|boutique|bons cadeaux|livrer/i);
});

test('every plugin on — both sections read exactly as before, in the same order', { skip: skipWithout(['hourly-resources', 'guest-app', 'gift-vouchers']) }, () => {
  const plugins = [
    { id: 'gift-vouchers', wording: vouchers },
    { id: 'guest-app', wording: shop, impact: true },
    { id: 'hourly-resources', wording: hourly, impact: true },
  ];
  assert.deepEqual(wordingOf(plugins), {
    closures: {
      stops: ['Réservation des nuits : site, plateformes et iCal', 'Séances, quand tous les logements sont fermés', 'Nuits retirées du taux d’occupation'],
      goes: ['Vente des bons cadeaux', 'Refusée s’il existe déjà une réservation sur ces dates'],
    },
    absences: {
      stops: ['Séances pendant l’absence, et celles à allumer pendant', 'Livraisons de la boutique : reprises au retour'],
      goes: ['Réservation des nuits, partout', 'Commandes de la boutique, livrées au retour', 'Vente des bons cadeaux', 'Ce qui est déjà réservé est honoré'],
      emptyMessage: 'Indiquez quand personne n’est sur place pour préparer une séance ou livrer.',
    },
  });
  assert.deepEqual(port.wording().groups, { sessions: 'Séances', orders: 'Commandes à livrer' });
});

test('« Absences » is listed only while a live plugin answers what is booked inside an absence', { skip: skipWithout(['gift-vouchers']) }, () => {
  assert.equal(wordingOf([{ id: 'gift-vouchers', wording: vouchers }]).absences, null);
  assert.deepEqual(wordingOf([{ id: 'gift-vouchers', wording: vouchers, impact: true }]).absences.goes, ['Réservation des nuits, partout', 'Vente des bons cadeaux', 'Ce qui est déjà réservé est honoré']);
});

test('a plugin that is not live adds nothing', { skip: skipWithout(['guest-app']) }, () => {
  registry.reset();
  registry.configure({ isActive: () => false, allows: () => true });
  const record = registry.ensure('guest-app');
  record.absenceWording = shop;
  record.absenceImpact = () => ({});
  assert.equal(composeWording(port.wording()).absences, null);
});

test('the conflicts answer carries the plugins’ group titles, the wording route the composed lines', { skip: skipWithout(['guest-app']) }, () => {
  const controller = buildController({ model: { findById: () => null, findOverlap: () => null }, impactOf: () => ({ sessions: [], orders: [] }), wordingOf: () => port.wording() });
  registry.reset();
  registry.configure({ isActive: () => true, allows: () => true });
  registry.ensure('guest-app').absenceWording = shop;
  const res = { json(body) { this.body = body; return this; } };
  controller.wording({}, res);
  assert.equal(res.body.closures.stops.length, 2);
  controller.conflicts({ query: { startAt: '2099-01-01T10:00', endAt: '2099-01-01T12:00' } }, res); // date-literal-ok: far ahead, never compared with today
  assert.deepEqual(res.body.titles, { orders: 'Commandes à livrer' });
});
