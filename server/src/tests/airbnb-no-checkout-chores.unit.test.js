// specs/platforms/airbnb-no-checkout-chores.md — a channel that forbids checkout chores (Airbnb) is a platform
// setting, `platforms.forbidsGuestChores`: the guest e-mails and the departure commit read it, never a
// platform name. The SAS read is pinned by plugins/sas/tests/sas-chore-free-channel.unit.test.js.

// specs/tech/server-test-isolation.md rule 3 — this file sets its own temporary database.
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gf-chores-')), 'guestflow.db');

const test = require('node:test');
const assert = require('node:assert/strict');

const { isChoreFreeChannel, setChoreFreeChannels, refreshChoreFreeChannels } = require('../domains/catalogue/utils/platformNameFormat');
const { buildContext } = require('../domains/emails/utils/emailContextBuilder');
const { create: createReservationsModel } = require('../domains/reservations/models/reservationsModel');
const { testDb, property, reservation, option } = require('./testDb');

// The operator ticked « Sans corvées de départ » on Airbnb.
setChoreFreeChannels(['Airbnb']);

// specs/platforms/airbnb-no-checkout-chores.md rules 2, 8
test('isChoreFreeChannel follows the ticked platforms, whatever the recorded casing', () => {
  assert.equal(isChoreFreeChannel('Airbnb'), true);
  assert.equal(isChoreFreeChannel(' airbnb '), true);
  assert.equal(isChoreFreeChannel('AIRBNB'), true);
  assert.equal(isChoreFreeChannel('AirbnbTente'), false, 'a platform row of its own, ticked on its own');
  assert.equal(isChoreFreeChannel('Booking'), false);
  assert.equal(isChoreFreeChannel(null), false);
  assert.equal(isChoreFreeChannel(''), false);
});

// specs/platforms/airbnb-no-checkout-chores.md rule 8 — nothing is ticked by name on a new database.
test('a channel nobody ticked forbids nothing, even when it is called Airbnb', () => {
  setChoreFreeChannels([]);
  try {
    assert.equal(isChoreFreeChannel('Airbnb'), false);
    const ctx = buildContext({
      reservation: { id: 1, startDate: '2026-12-01', endDate: '2026-12-03', adults: 2, propertyId: 1, platform: 'Airbnb' },
      client: { firstName: 'A' }, property: { id: 1, name: 'La Granja' }, options: [], settings: {}, stayFacts: {},
    });
    assert.equal(ctx.flags.hasCleaningOption, false);
  } finally {
    setChoreFreeChannels(['Airbnb']);
  }
});


// specs/platforms/airbnb-no-checkout-chores.md rule 6
test('e-mails: the Airbnb cleaning line is a booked ménage, and an Airbnb guest is never told the ménage is theirs', () => {
  const ctx = (reservation, customOptions = []) => buildContext({
    reservation: { id: 1, startDate: '2026-12-01', endDate: '2026-12-03', adults: 2, propertyId: 1, ...reservation },
    client: { firstName: 'A' }, property: { id: 1, name: 'La Granja' }, options: [], customOptions, settings: {}, stayFacts: {},
  });
  const paid = ctx({ platform: 'Airbnb' }, [{ description: 'Frais de ménage (Airbnb)', amount: 122 }]);
  assert.equal(paid.flags.hasCleaningOption, true, 'J-1: no « il reste à votre charge »');
  assert.match(paid.vars.cleaningParagraph, /option ménage/);

  const unpaid = ctx({ platform: 'Airbnb' });
  assert.equal(unpaid.flags.hasCleaningOption, true);
  assert.equal(unpaid.vars.cleaningParagraph, '', 'J-2: no written chore request');

  const booking = ctx({ platform: 'Booking' });
  assert.equal(booking.flags.hasCleaningOption, false, 'other channels unchanged');
  assert.match(booking.vars.cleaningParagraph, /rendre le logement comme vous l'avez trouvé/);
});

function makeDepartureDb(platform) {
  const db = testDb();
  const propertyId = property(db, { id: 7, defaultCautionAmount: 500 });
  reservation(db, { id: 1, propertyId, adults: 2, platform });
  option(db, { id: 9, title: 'Ménage', autoOptionType: 'cleaning', price: 80, priceType: 'per_stay' });
  return db;
}

// specs/platforms/airbnb-no-checkout-chores.md rule 7
test('departure commit: the ménage line is dropped on a chore-free channel', () => {
  const commit = (platform) => {
    const db = makeDepartureDb(platform);
    createReservationsModel(db).commitDepartureSas(1, {
      endOfStayComplementDetail: [{ label: 'Ménage de fin de séjour', qty: 1, unitPrice: 80, amount: 80 }],
    });
    return db.prepare('SELECT endOfStayComplementAmount FROM reservations WHERE id = 1').get().endOfStayComplementAmount;
  };
  assert.equal(commit('Airbnb'), 0, 'the line is dropped whatever the client sends');
  assert.equal(commit('Booking'), 80);
});
