// Shared fixture of the « Mon bain » suites (specs/guest-app/guest-app-bath-session-access.md §7): the plugin's real routers on an in-memory database, one bath (resource 5) whose space is on,
// two drinks sold in the app, and a fake of the outside-booking offer `hourly-resources` declares — it answers the booking the test holds in `state`. Not a test file.
const {
  addOption, addResource, freshDb, openService, paris, sell, startApi,
} = require('./guestAppFixtures');
const { memorySettings } = require('../index');
const createBathSpacesModel = require('../models/bathSpacesModel');
const createSessionLinksModel = require('../models/sessionLinksModel');

const HOST = 'bain.example.test';
const DAY = '2099-07-07';
const BOOKING_ID = 7;
const RESOURCE_ID = 5;

/** What the offer's `sessionOf` hands back, 19:00-21:00 on `DAY`; a suite changes the fields it needs. */
const newBooking = (over = {}) => ({
  bookingId: BOOKING_ID, resourceId: RESOURCE_ID, resourceName: 'Bain nordique', date: DAY, start: '19:00', end: '21:00', people: 2, firstName: 'Marie', clientEmail: 'marie@example.test', ignitionDoneAt: null, arrivedAt: null, ...over,
});

/** The offer the guest app asks: the held booking, the engine's price (6 € a drink, 14 € a board), what was added and extended is recorded for the assertions. */
function fakeOffer(state) {
  const cents = { 'option:10': 600, 'option:11': 1400, ...state.cents };
  const vat = { 'option:10': 20, 'option:11': 10 };
  return {
    sessionOf: (id) => (state.booking && Number(id) === state.booking.bookingId ? { ...state.booking } : null),
    sessionsAround: () => (state.booking ? [{ ...state.booking }] : []),
    priceLines: ({ lines }) => (state.priceRefusal ? {
      ok: false, code: 'NOT_SELLABLE', message: 'Article non vendable hors séjour.', articleRef: state.priceRefusal,
    } : {
      ok: true,
      totalCents: lines.reduce((sum, l) => sum + cents[l.articleRef] * l.quantity, 0),
      lines: lines.map((l) => ({ articleRef: l.articleRef, label: l.articleRef, quantity: l.quantity, totalCents: cents[l.articleRef] * l.quantity, vatRate: vat[l.articleRef] })),
    }),
    addLines: (args) => {
      if (state.failAdd) return { ok: false, code: 'SALE_REFUSED', message: 'refused' };
      state.added.push(args);
      return { ok: true, saleId: 1 };
    },
    // A fictitious session (the demo) is extended an hour from its own end; a booking answers what the suite set.
    extendQuote: (args) => {
      (state.extendQuotes = state.extendQuotes || []).push(args);
      if (!args.session || !state.extend.ok) return state.extend;
      const hour = String(Number(args.session.end.slice(0, 2)) + 1).padStart(2, '0');
      return { ...state.extend, endTime: `${hour}:${args.session.end.slice(3)}` };
    },
    extend: (args) => {
      if (!state.extend.ok) return state.extend;
      if (args.fromEnd && args.fromEnd !== state.booking.end) return { ok: false, code: 'EXTENSION_STALE', message: 'stale' };
      state.extended.push(args);
      state.booking = { ...state.booking, end: state.extend.endTime };
      return { ok: true, endTime: state.extend.endTime, totalCents: state.extend.totalCents };
    },
    sendAppLink: async (args) => { state.appLinks.push(args); return { sent: true }; },
  };
}

const fakePayments = (minted) => () => ({
  saleLink: async (sale, options) => { minted.push({ sale, options }); return { linkId: minted.length, url: `https://pay.example.test/${minted.length}` }; },
  refreshBasketLink: async () => 'open',
  withdrawBasketLink: async () => 'cancelled',
});

/** `{ db, call, clock, state, minted, pushes, api, spaces, links, close }` — the clock stands at `at` (default: 15:00 on the day, four hours before the session). */
async function startBath({
  at = [DAY, '15:00'], modules = null, withService = true, api = {},
} = {}) {
  const db = freshDb();
  addOption(db, { id: 10, title: 'Bière locale', price: 6 });
  addOption(db, { id: 11, title: 'Planche apéro', price: 14 });
  sell(db, 'option', 10, { needsStaff: 1, maxQuantity: 6 });
  sell(db, 'option', 11, { needsStaff: 0, maxQuantity: 4 });
  addResource(db, { id: RESOURCE_ID, name: 'Bain nordique', lodgings: [] });
  if (withService) openService(db, [['08:00', '22:30']]);
  const state = {
    booking: newBooking(), added: [], extended: [], appLinks: [], extend: { ok: true, minutes: 60, endTime: '22:00', totalCents: 4500, vatRate: 20 },
  };
  const minted = [];
  const pushes = [];
  const settings = memorySettings();
  const ctx = await startApi(db, {
    guestHost: HOST,
    ...api,
    settingsStore: () => settings,
    // `state.offerOff` — the bookings plugin switched off: the SDK hands out no offer.
    bookingAccess: () => (state.offerOff ? null : fakeOffer(state)),
    payments: fakePayments(minted),
    push: () => ({ sendToPref: async (...args) => { pushes.push(args); } }),
    suggestions: api.suggestions || (() => [
      { articleRef: 'option:10', label: 'Bière locale', unitCents: 600, max: 6 },
      { articleRef: 'option:11', label: 'Planche apéro', unitCents: 1400, max: 4 },
    ]),
  });
  ctx.clock.now = paris(...at);
  const spaces = createBathSpacesModel(db);
  spaces.save(RESOURCE_ID, { enabled: true, ...(modules ? { modules } : {}) }, new Date('2099-01-01T00:00:00Z'));
  const links = createSessionLinksModel(db);
  const token = () => links.ensure(BOOKING_ID, new Date('2099-01-01T00:00:00Z')).token;
  const open = () => ctx.call('POST', '/public/v1/guest/sessions', { sessionToken: token() });
  return {
    db, ...ctx, state, minted, pushes, spaces, links, token, open, settings,
  };
}

const move = (ctx, ymd, time) => { ctx.clock.now = paris(ymd, time); };

module.exports = {
  BOOKING_ID, DAY, HOST, RESOURCE_ID, fakeOffer, move, newBooking, startBath,
};
