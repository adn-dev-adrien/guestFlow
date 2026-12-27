// The iCal sources and the merged platform list of a property (specs/platforms/platforms-and-ical-rework.md §4.3).
// Mounted on /api/properties: the path stays the property's, the sources are the calendar domain's.
const router = require('express').Router();
const ical = require('../controllers/propertyIcalController');

router.get('/:id/platforms', ical.listPlatforms);

router.get('/:id/ical-listings', require('../controllers/icalListingsController').ofProperty);
router.get('/:id/ical-sources', ical.listSources);
router.post('/:id/ical-sources', ical.createSource);
router.put('/:id/ical-sources/:sourceId', ical.updateSource);
router.delete('/:id/ical-sources/:sourceId', ical.removeSource);
router.post('/:id/ical-sources/:sourceId/sync', ical.sync);
router.post('/:id/ical-sources/sync-all', ical.syncAll);

module.exports = router;
