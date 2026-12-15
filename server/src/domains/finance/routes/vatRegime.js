// specs/accounting/vat-optional-mode.md §4.3 — the VAT regime and its switch. Mounted on /api/settings: the path stays the settings', the regime is finance's.
const router = require('express').Router();
const vatRegime = require('../controllers/vatRegimeController');

router.get('/vat-regime', vatRegime.getState);
router.post('/vat-regime/preview', vatRegime.preview);
router.post('/vat-regime/switch', vatRegime.makeSwitch);
router.delete('/vat-regime/periods/:id', vatRegime.remove);

module.exports = router;
