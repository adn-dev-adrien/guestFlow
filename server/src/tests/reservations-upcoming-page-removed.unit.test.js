const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// specs/planning/upcoming-reservations-cards.md rule 11 — the unreachable « Réservations à venir » page is gone,
// and with it GET /api/reservations/upcoming (the Planning « À faire » covers the need).
const router = require('../domains/reservations/routes/reservations');

test('no GET /upcoming route is registered on the reservations router', () => {
  const paths = router.stack.filter((layer) => layer.route && layer.route.methods.get).map((layer) => layer.route.path);
  assert.ok(paths.includes('/:id'), 'the router itself is loaded');
  assert.ok(!paths.includes('/upcoming'));
});

test('the page, its model and its controller are deleted', () => {
  const root = path.join(__dirname, '..', '..', '..');
  for (const file of [
    'client/src/pages/ReservationsUpcomingPage.jsx',
    'server/src/domains/reservations/models/upcomingReservationsModel.js',
    'server/src/domains/reservations/controllers/upcomingReservationsController.js',
  ]) assert.ok(!fs.existsSync(path.join(root, file)), file);
});
