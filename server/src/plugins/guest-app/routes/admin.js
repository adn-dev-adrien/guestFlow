/** `/api/guest-app/**` — the operator's side (specs/guest-app/guest-app.md §4.3). */

const express = require('express');

function buildAdminRouter({
  lodgings, items, serviceHours, studio, studioSettings, stayLinks, orders, home, places, arrivalTime, arrivalSignal, bedPlan, bathAdmin, subjects, evCharge, estate,
}) {
  const router = express.Router();
  router.get('/lodgings/:propertyId', lodgings.read);
  router.put('/lodgings/:propertyId', lodgings.write);
  router.post('/lodgings/:propertyId/regenerate-qr', lodgings.regenerateQr);
  // specs/guest-app/guest-app-home-automation.md rules 12-16.
  router.get('/lodgings/:propertyId/home', home.studioRead);
  router.put('/lodgings/:propertyId/home', home.studioWrite);
  router.post('/lodgings/:propertyId/home/preview', home.studioPreview);
  router.get('/lodgings/:propertyId/qr-poster.pdf', lodgings.qrPoster);
  router.get('/reservations/:id/stay-link', stayLinks.read);
  router.post('/reservations/:id/stay-link/regenerate', stayLinks.regenerate);
  // specs/sas/arrival-sas-rework.md rules 22-25 — the arrival SAS plans the bath through the guest app's own shifts, prices and move rules.
  router.get('/reservations/:id/bath/shifts', arrivalTime.adminShifts);
  router.post('/reservations/:id/bath/move/quote', arrivalTime.adminQuote);
  router.post('/reservations/:id/bath/move', arrivalTime.adminMove);
  // specs/guest-app/guest-app-arrival-signal.md rule 15 — « Arrivé à 16 h 42 » on the fiches, the chips of the planning cards.
  router.get('/reservations/:id/arrival-signal', arrivalSignal.reservationRead);
  // specs/guest-app/guest-app-party-and-beds.md rule 30 — the fiche's « Couchages (appli séjour) » block.
  router.get('/reservations/:id/beds', bedPlan.staffRead);
  // Section D rule 38 — « Fiche liée » on both fiches.
  router.get('/reservations/:id/overflow-link', bedPlan.overflowLink);
  router.get('/resource-bookings/:id/arrival-signal', arrivalSignal.bookingRead);
  router.get('/arrival-signals/pending', arrivalSignal.pending);
  // specs/guest-app/guest-app-ev-charging.md rules 4-13 — who the garage socket bills.
  router.get('/ev-charging', evCharge.readOperator);
  router.put('/ev-charging/payer', evCharge.setPayer);
  router.get('/items', items.list);
  router.get('/items/:kind/:id', items.read);
  router.put('/items/:kind/:id', items.write);
  router.get('/stock', items.stockList);
  router.get('/orders', orders.list);
  // Rule 44bis — the home's card of the orders of the last 24 hours (admin only: the reception's list is not widened).
  router.get('/orders/recent', orders.recent);
  router.post('/orders/:id/delivered', orders.delivered);
  router.post('/orders/:id/amend', orders.amend);
  router.post('/orders/:id/cancel', orders.cancel);
  router.get('/planning/order-cards', orders.planningCards);
  router.get('/service-hours', serviceHours.read);
  router.put('/service-hours', serviceHours.write);

  // specs/guest-app/guest-app-local-amenities.md rules 15-16.
  router.get('/places', places.studioList);
  router.post('/places', places.create);
  router.put('/places/:id', places.update);
  router.delete('/places/:id', places.remove);

  // specs/guest-app/guest-app-estate-map.md §4.3 — the recipes of the cards.
  router.post('/estate-cards/import', estate.receiveRecipe, estate.importRecipe);
  router.get('/estate-cards/:id/recipe', estate.exportRecipe);

  // specs/guest-app/guest-app-bath-session-access.md rules 12, 20 — the bath spaces of the Studio, and each one's own booklet (scope `-resourceId`).
  router.get('/bath-spaces', bathAdmin.list);
  router.put('/bath-spaces/:resourceId', bathAdmin.write);
  router.get('/studio/bath-spaces/:resourceId', bathAdmin.one);
  router.get('/studio/bath-spaces/:resourceId/booklet', studio.readBooklet);
  router.put('/studio/bath-spaces/:resourceId/booklet', studio.writeBooklet);
  router.get('/studio/bath-spaces/:resourceId/preview', studio.preview);
  router.post('/studio/bath-spaces/:resourceId/publish', studio.publish);
  router.post('/studio/bath-spaces/:resourceId/pages', studio.createPage);
  router.delete('/studio/pages/:id/bath-placements/:resourceId', studio.unshare);
  // specs/guest-app/guest-app-studio-subject-interface.md §4.3 — the generic Studio: what GuestFlow declares, its screens, saves, previews, actions and field operations.
  router.get('/studio/subjects', subjects.list);
  router.get('/studio/subjects/:type/:id/screens/:screen', subjects.screen);
  router.put('/studio/subjects/:type/:id/screens/:screen', subjects.save);
  router.post('/studio/subjects/:type/:id/screens/:screen/preview', subjects.preview);
  router.post('/studio/subjects/:type/:id/screens/:screen/actions/:action', subjects.action);
  router.post('/studio/subjects/:type/:id/fields/:field/ops/:op', studio.receiveFile, subjects.op);
  router.get('/studio/lodgings', studioSettings.lodgingsList);
  router.get('/studio/settings', studioSettings.read);
  router.put('/studio/settings', studioSettings.write);
  router.post('/studio/soliomap/sync', studioSettings.sync);
  // specs/guest-app/guest-app-demo-mode.md rules 1, 2 — the demo link, admin only like the rest of the Studio.
  router.get('/studio/demo-link', studioSettings.demoLinkRead);
  router.post('/studio/demo-link/regenerate', studioSettings.demoLinkRegenerate);
  router.get('/studio/lodgings/:propertyId/booklet', studio.readBooklet);
  router.put('/studio/lodgings/:propertyId/booklet', studio.writeBooklet);
  router.get('/studio/lodgings/:propertyId/preview', studio.preview);
  router.get('/studio/lodgings/:propertyId/search', studio.search);
  router.post('/studio/lodgings/:propertyId/publish', studio.publish);
  router.post('/studio/lodgings/:propertyId/pages', studio.createPage);
  router.get('/studio/pages/:id', studio.readPage);
  router.put('/studio/pages/:id', studio.updatePage);
  router.delete('/studio/pages/:id', studio.deletePage);
  router.post('/studio/pages/:id/placements', studio.share);
  router.delete('/studio/pages/:id/placements/:propertyId', studio.unshare);
  router.post('/studio/pages/:id/duplicate', studio.duplicate);
  router.post('/studio/pages/:id/blocks', studio.createBlock);
  router.put('/studio/pages/:id/blocks/order', studio.reorderBlocks);
  router.put('/studio/blocks/:id', studio.updateBlock);
  router.delete('/studio/blocks/:id', studio.deleteBlock);
  router.get('/studio/media', studio.listMedia);
  router.post('/studio/media', studio.receiveFile, studio.uploadMedia);
  router.put('/studio/media/:id', studio.updateMedia);
  return router;
}

module.exports = { buildAdminRouter };
