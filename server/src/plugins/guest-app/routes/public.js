/**
 * `/public/v1/guest/**` (specs/guest-app/guest-app.md §4.3). Thin: parse → controller → JSON. Same-origin with the guest
 * app, cookie-authenticated, never the site's shared key. Nothing a session reads may be cached.
 */

const express = require('express');
const { requireModule } = require('../middleware/guestSession');

const { webManifest } = require('../webManifest');
const { languageOf } = require('../language');

function buildPublicRouter({
  controller, shop, orders, arrivalTime, booklet, guestSession, limiters, appName = () => null, manifestModules = () => [], home, places, note, bath, arrivalSignal, babyBed, bedPlan, party, stayCode, evCharge, estate,
}) {
  const router = express.Router();
  // Rule 52 — the install manifest: the same for every guest, readable before any session, revalidated on each read.
  router.get('/manifest.webmanifest', limiters.read, (req, res) => {
    res.set({ 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.send(JSON.stringify(webManifest({ appName: appName(), modules: manifestModules(), lang: languageOf(req, null) })));
  });
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  // specs/guest-app/guest-app-bath-session-access.md — « Mon bain »: the routes of a session opened from an outside booking's link come first and hand every other guest over
  // to the stay's route of the same path (`next('route')`), so the stay's routes below are untouched.
  const onlyVisit = (req, res, next) => (req.guest && req.guest.kind === 'session' ? next() : next('route'));
  const visitRoute = [limiters.read, guestSession.requireSession, onlyVisit];
  const visitModule = (key) => requireModule(key, bath.shownKeysOf);
  router.get('/me/session', ...visitRoute, bath.sessionRead);
  router.get('/me', ...visitRoute, bath.me);
  router.get('/lodging', limiters.read, (req, res, next) => {
    const guest = guestSession.load(req);
    if (!guest || guest.kind !== 'session') return next('route');
    req.guest = guest;
    return bath.lodging(req, res);
  });
  router.get('/gate', ...visitRoute, bath.gateRead);
  router.get('/shop', ...visitRoute, visitModule('shop'), bath.shopRead);
  router.post('/shop/delivery-slots', ...visitRoute, visitModule('shop'), bath.deliverySlots);
  router.post('/orders/quote', ...visitRoute, visitModule('shop'), bath.quote);
  router.post('/orders', ...visitRoute, visitModule('shop'), limiters.order, limiters.cardOrder, bath.create);
  router.get('/orders', ...visitRoute, visitModule('orders'), bath.list);
  router.get('/orders/:id', limiters.status, ...visitRoute, bath.read);
  router.post('/orders/:id/abandon', ...visitRoute, bath.abandon);
  router.post('/session/extend/quote', ...visitRoute, bath.extendQuote);
  router.post('/session/extend', ...visitRoute, limiters.cardOrder, bath.extend);
  router.post('/sessions', limiters.session, (req, res, next) => (req.body && req.body.sessionToken !== undefined ? bath.open(req, res) : controller.createSession(req, res, next)));
  router.post('/sessions/lookup', limiters.lookup, controller.lookup);
  // specs/platforms/airbnb-scheduled-messages.md rules 1-3 — a platform's confirmation code opens the stay it names.
  router.post('/stay-code', limiters.stayCode, stayCode.open);
  // specs/guest-app/guest-app-demo-mode.md rules 1, 7 — the demo link opens a demo session; a demo session switches its lodging and moment.
  router.post('/sessions/demo', limiters.session, controller.createDemoSession);
  router.post('/sessions/demo/switch', limiters.read, guestSession.requireSession, controller.switchDemo);
  router.get('/me', limiters.read, guestSession.requireSession, controller.me);
  router.get('/lodging', limiters.read, controller.lodging);
  // Rules 12-14 — the gate tile's door: the stay's key link, for a stay session only.
  router.get('/gate', limiters.read, guestSession.requireSession, controller.gateRead);
  const shopRoute = [limiters.read, guestSession.requireSession, requireModule('shop', controller.shownKeysOf)];
  router.get('/shop', ...shopRoute, shop.read);
  router.get('/shop/resources/:id/slots', ...shopRoute, guestSession.requireStayGuest, shop.slots);
  router.get('/shop/resources/:id/blocks', ...shopRoute, guestSession.requireStayGuest, shop.blocks);
  router.get('/shop/resources/:id/move-check', ...shopRoute, guestSession.requireStayGuest, shop.moveCheck);
  // specs/guest-app/guest-app-arrival-time.md rule 33 — the later starts of a bath session (the arrival hour's, and « Changer une séance »).
  router.get('/shop/resources/:id/shifts', ...shopRoute, guestSession.requireStayGuest, arrivalTime.shifts);
  router.post('/shop/resources/:id/shifts', ...shopRoute, guestSession.requireStayGuest, limiters.arrivalTime, limiters.cardOrder, arrivalTime.shift);
  router.post('/shop/delivery-slots', ...shopRoute, guestSession.requireStayGuest, shop.deliverySlots);
  // Rules 32-38 — a stay's orders: the quote, the order and its page belong to the shop, the list to « Mes commandes ».
  const stayShop = [...shopRoute, guestSession.requireStayGuest];
  router.post('/orders/quote', ...stayShop, orders.quote);
  // Rules 1-18 — the arrival hour: the hours offered, the quote, the save (a card payment is an order of kind `arrivalTime`).
  const arrivalRoute = [limiters.read, guestSession.requireSession, guestSession.requireStayGuest];
  router.get('/arrival-time', ...arrivalRoute, arrivalTime.read);
  router.post('/arrival-time/quote', ...arrivalRoute, arrivalTime.quote);
  router.post('/arrival-time', ...arrivalRoute, limiters.arrivalTime, limiters.cardOrder, arrivalTime.save);
  router.post('/orders', ...stayShop, limiters.order, limiters.cardOrder, orders.create);
  // specs/guest-app/guest-app-arrival-signal.md rules 5-9 — « Signaler mon arrivée »: a stay's or a bath session's, the controller tells them apart.
  router.post('/arrival-signal', limiters.read, guestSession.requireSession, limiters.arrivalTime, arrivalSignal.send);
  // specs/guest-app/guest-app-baby-bed-offer.md rule 5 — the cots a stay session books for its babies.
  router.post('/baby-bed', limiters.read, guestSession.requireSession, guestSession.requireStayGuest, limiters.arrivalTime, babyBed.book);
  // specs/guest-app/guest-app-party-and-beds.md rules 13-27 — « Couchages »: the plan of the lodging with the stay's assignment, and the validation.
  router.get('/beds', limiters.read, guestSession.requireSession, guestSession.requireStayGuest, bedPlan.read);
  router.post('/beds/suggest', limiters.read, guestSession.requireSession, guestSession.requireStayGuest, bedPlan.suggest);
  router.put('/beds', limiters.read, guestSession.requireSession, guestSession.requireStayGuest, bedPlan.write);
  // Section D rule 37 — the overflow lodging's plan, an extra tab of the page.
  router.get('/beds/overflow', limiters.read, guestSession.requireSession, guestSession.requireStayGuest, bedPlan.overflowRead);
  router.post('/beds/overflow/suggest', limiters.read, guestSession.requireSession, guestSession.requireStayGuest, bedPlan.overflowSuggest);
  router.put('/beds/overflow', limiters.read, guestSession.requireSession, guestSession.requireStayGuest, bedPlan.overflowWrite);
  // specs/guest-app/guest-app-party-and-beds.md rules 1-10 — « Voyageurs »: the party, the server's quote of an addition, and the addition (a card payment is an order of kind `party`).
  const partyRoute = [limiters.read, guestSession.requireSession, guestSession.requireStayGuest];
  router.get('/party', ...partyRoute, party.read);
  router.post('/party/quote', ...partyRoute, party.quote);
  router.post('/party', ...partyRoute, limiters.arrivalTime, limiters.cardOrder, party.add);
  // specs/gift-vouchers/gift-voucher-campaigns.md rule 37 — the text of the terms the cart asks the guest to accept.
  // Rule 15 of the arrival hour — an arrival-hour payment and the terms of a bath it moves do not need the shop module: without it they are all these three routes read.
  const shopOr = (onlyWithout) => (req, res, next) => (controller.shownKeysOf(req).includes('shop') ? next() : onlyWithout(req, res, next));
  const stayGuest = [guestSession.requireSession, guestSession.requireStayGuest];
  router.get('/terms/:activity', limiters.read, ...stayGuest, shopOr(orders.hourlyTermsOnly), orders.termsText);
  // specs/sas/arrival-sas-rework.md rules 14, 30 — « Ma note » and its card payment, on the orders module.
  router.get('/note', limiters.read, guestSession.requireSession, requireModule('orders', controller.shownKeysOf), guestSession.requireStayGuest, note.read);
  router.post('/note/pay', limiters.read, limiters.cardOrder, guestSession.requireSession, requireModule('orders', controller.shownKeysOf), guestSession.requireStayGuest, note.pay);
  router.get('/orders', limiters.read, guestSession.requireSession, requireModule('orders', controller.shownKeysOf), guestSession.requireStayGuest, orders.list);
  // §4.3 — the return page polls the order, and an unpaid one is read at the provider: the core's payment-status budget.
  router.get('/orders/:id', limiters.status, limiters.read, ...stayGuest, shopOr(orders.arrivalOrderOnly), orders.read);
  router.post('/orders/:id/abandon', limiters.read, ...stayGuest, shopOr(orders.arrivalOrderOnly), orders.abandon);
  // Rule 5 — the booklet reads for a session or, in visitor mode, for the printed code.
  const bookletRoute = [limiters.read, booklet.reader, requireModule('booklet', controller.shownKeysOf)];
  router.get('/booklet', ...bookletRoute, booklet.index);
  router.get('/booklet/search', ...bookletRoute, booklet.search);
  router.get('/booklet/pages/:slug', ...bookletRoute, booklet.page);
  // specs/guest-app/guest-app-local-amenities.md rules 1, 5 — the « Pratique » places: a session or, in visitor mode, the printed code.
  router.get('/places', limiters.read, booklet.reader, requireModule('places', controller.shownKeysOf), places.guestRead);
  // specs/guest-app/guest-app-estate-map.md §4.3 — the same readers as « Pratique », and « Mon bain ».
  router.get('/estate', limiters.read, booklet.reader, requireModule('estate', controller.shownKeysOf), estate.guestRead);
  // specs/guest-app/guest-app-home-automation.md rules 17-22 — the « Domotique » page, a stay session only.
  const homeRoute = [limiters.read, guestSession.requireSession, requireModule('home', controller.shownKeysOf), guestSession.requireStayGuest];
  router.get('/home', ...homeRoute, home.read);
  router.post('/home/lights/:lightId', ...homeRoute, limiters.homeCommand, home.switchLight);
  // specs/guest-app/guest-app-heating-control.md rules 1, 8, 10 — a bedroom's heating, once the house pre-heated.
  router.post('/home/heating/:roomId', ...homeRoute, limiters.homeHeating, home.switchHeating);
  router.get('/home/commands/:id', limiters.read, ...homeRoute.slice(1), limiters.homeStatus, home.command);
  // specs/guest-app/guest-app-ev-charging.md rules 14-16 — the « Recharge » page, a stay session only.
  router.get('/ev-charging', limiters.read, guestSession.requireSession, requireModule('evCharging', controller.shownKeysOf), guestSession.requireStayGuest, evCharge.readGuest);
  return router;
}

module.exports = { buildPublicRouter };
