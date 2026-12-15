const router = require('express').Router();
const ctrl = require('../controllers/propertiesController');
const optionDefaults = require('../controllers/propertyOptionDefaultsController');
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

module.exports = router;
