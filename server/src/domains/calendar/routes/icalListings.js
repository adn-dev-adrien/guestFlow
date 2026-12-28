// Grouped platform listings (specs/platforms/grouped-platform-listings.md §4.3), mounted on /api/ical-listings.
const router = require('express').Router();
const ctrl = require('../controllers/icalListingsController');

router.get('/', ctrl.list);
router.post('/', ctrl.create);
router.put('/:id', ctrl.update);
router.delete('/:id', ctrl.remove);
router.get('/:id/price-grid', ctrl.getPriceGrid);
router.post('/:id/price-grid/reported', ctrl.markPricesReported);
router.post('/:id/regenerate-token', ctrl.regenerateToken);
router.put('/:id/sources/:platformKey', ctrl.saveSource);
router.delete('/:id/sources/:platformKey', ctrl.removeSource);
router.post('/:id/sources/:platformKey/sync', ctrl.syncSource);

module.exports = router;
