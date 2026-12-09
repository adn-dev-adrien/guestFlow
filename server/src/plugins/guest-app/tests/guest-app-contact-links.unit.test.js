// specs/guest-app/guest-app-establishment-contacts-and-directions.md rules 1 and 19 — the shared contacts reach « Mon séjour » and « Mon bain » with their `telUrl`, `whatsappUrl` and
// `mailto` already built by the server (the booklet's `contactView`), so the « Urgences & contacts » sheet only renders them.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['hourly-resources'])) return;

const { startStudio, setEstate } = require('./studioFixtures');
const { guestContactsOf } = require('../establishmentFacts');
const createLodgingsModel = require('../models/lodgingsModel');
const createBathSpacesModel = require('../models/bathSpacesModel');

const run = (body) => async () => {
  const studio = await startStudio();
  try { await body(studio); } finally { await studio.close(); }
};

const LIST = [
  {
    name: 'Sophie', role: 'Accueil', phone: '06 12 34 56 78', whatsapp: '+33 6 12 34 56 78', email: 'sophie@example.test',
  },
  { name: 'Voisin', phone: '04 75 00 00 00' },
  { name: 'Claire' },
];

test('rule 19: every link is built on the server, from the typed value, and a field left empty gives no link', run(async ({ db }) => {
  setEstate(db, { contacts: LIST });
  assert.deepEqual(guestContactsOf(db), [
    {
      name: 'Sophie', role: 'Accueil', phone: '06 12 34 56 78', telUrl: 'tel:0612345678', whatsapp: '+33 6 12 34 56 78', whatsappUrl: 'https://wa.me/33612345678', email: 'sophie@example.test', mailto: 'mailto:sophie@example.test',
    },
    { name: 'Voisin', phone: '04 75 00 00 00', telUrl: 'tel:0475000000' },
    { name: 'Claire' },
  ]);
}));

test('rules 1, 19: « Mon séjour » and « Mon bain » read the same links, from the core settings only', run(async ({ db }) => {
  setEstate(db, { contacts: LIST });
  const expected = guestContactsOf(db);
  assert.equal(expected[0].whatsappUrl, 'https://wa.me/33612345678');
  assert.deepEqual(createLodgingsModel(db).get(1).contacts, expected);
  assert.deepEqual(createBathSpacesModel(db).get(5).contacts, expected);
}));

test('rule 19 (international form): a WhatsApp number typed in national, 00 or + form opens the same wa.me/33… link; a foreign + number stays as typed', run(async ({ db }) => {
  setEstate(db, {
    contacts: ['06 12 34 56 78', '0033 6 12 34 56 78', '+33 6 12 34 56 78', '+44 7700 900123'].map((whatsapp, i) => ({ name: `C${i}`, whatsapp })),
  });
  assert.deepEqual(guestContactsOf(db).map((c) => c.whatsappUrl), [
    'https://wa.me/33612345678', 'https://wa.me/33612345678', 'https://wa.me/33612345678', 'https://wa.me/447700900123',
  ]);
}));

test('rule 19 (bracketed trunk 0): « +33 (0)6 … » and « 0033 (0)6 … » open the same wa.me/33… link as « 06 … », and share its migration key', run(async ({ db }) => {
  setEstate(db, {
    contacts: ['+33 (0)6 12 34 56 78', '0033 (0) 6 12 34 56 78', '+44 (0)7700 900123', '(0)6 12 34 56 78'].map((whatsapp, i) => ({ name: `C${i}`, whatsapp })),
  });
  assert.deepEqual(guestContactsOf(db).map((c) => c.whatsappUrl), ['https://wa.me/33612345678', 'https://wa.me/33612345678', 'https://wa.me/447700900123', 'https://wa.me/33612345678']);
  assert.equal(require('../phoneDigits').internationalDigits('+33 (0)6 12 34 56 78'), require('../phoneDigits').internationalDigits('06 12 34 56 78'));
}));
