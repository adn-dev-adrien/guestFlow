const router = require('express').Router();
const ctrl = require('../controllers/propertiesController');
const ical = require('../controllers/propertyIcalController');
const optionDefaults = require('../controllers/propertyOptionDefaultsController');
const welcomePack = require('../../settings/controllers/welcomePackController');
const arrivalFacts = require('../../reservations/controllers/propertyArrivalFactsController').buildController({ database: require('../../../database') });
const { handlePhotoUpload, handleDocumentUpload } = require('../utils/propertyUploads');

// Properties
router.get('/', ctrl.list);
router.get('/platform-colors', ctrl.platformColors);
router.get('/article-labels', ctrl.articleLabels);
router.get('/limits', ctrl.limits);
router.get('/min-nights', ctrl.minNights);
router.get('/email-hooks', ctrl.emailHooks);
router.put('/email-hooks', ctrl.saveEmailHooks);
router.put('/order', ctrl.saveOrder);
router.get('/:id', ctrl.getOne);
router.post('/:id/pricing/progressive-preview', ctrl.progressivePreview);
router.post('/', handlePhotoUpload, ctrl.create);
router.put('/:id', handlePhotoUpload, ctrl.update);
router.delete('/:id', ctrl.remove);

// Arrival facts of the guest emails (specs/emails/guest-email-texts-made-simple.md rules 1–2).
router.get('/:id/arrival-facts', arrivalFacts.get);
router.put('/:id/arrival-facts', arrivalFacts.save);

// Pricing rules
router.post('/:id/pricing', ctrl.addPricing);
router.put('/:id/pricing/:ruleId', ctrl.updatePricing);
router.delete('/:id/pricing/:ruleId', ctrl.deletePricing);
router.post('/:id/pricing/apply-to', ctrl.applyPricing);
router.post('/:id/pricing/assign-dates', ctrl.assignPricingDateRange);
router.get('/:id/platform-prices', ctrl.platformPrices);

// Documents
router.post('/:id/documents', handleDocumentUpload, ctrl.addDocument);
router.get('/:id/documents/:docId/file', ctrl.downloadDocument);
router.delete('/:id/documents/:docId', ctrl.deleteDocument);

// Property ↔ options linkage
router.put('/:id/options', ctrl.setOptions);

// Per-property option DEFAULTS (specs/linen/weekly-bed-linen-tracking.md §3.7).
router.get('/:id/option-defaults', optionDefaults.listForProperty);
router.put('/:id/option-defaults/:optionId', optionDefaults.setForProperty);
router.delete('/:id/option-defaults/:optionId', optionDefaults.unsetForProperty);

// Welcome pack applied by the reservation form on own-channel bookings
// (specs/options/welcome-pack-auto-options.md §4.3).
router.get('/:id/welcome-pack', welcomePack.forProperty);

// Merged platform list for a property (specs/platforms/platforms-and-ical-rework.md §4.3): every platform +
// this property's iCal-source config + the global colour.
router.get('/:id/platforms', ical.listPlatforms);

// iCal sources
router.get('/:id/ical-sources', ical.listSources);
router.post('/:id/ical-sources', ical.createSource);
router.put('/:id/ical-sources/:sourceId', ical.updateSource);
router.delete('/:id/ical-sources/:sourceId', ical.removeSource);
router.post('/:id/ical-sources/:sourceId/sync', ical.sync);
router.post('/:id/ical-sources/sync-all', ical.syncAll);

module.exports = router;
