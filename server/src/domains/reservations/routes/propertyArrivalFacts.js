// Arrival facts of the guest emails (specs/emails/guest-email-texts-made-simple.md rules 1–2).
// Mounted on /api/properties: the path stays the property's, the facts are the reservations domain's.
const router = require('express').Router();
const arrivalFacts = require('../controllers/propertyArrivalFactsController').buildController({ database: require('../../../database') });

router.get('/:id/arrival-facts', arrivalFacts.get);
router.put('/:id/arrival-facts', arrivalFacts.save);

module.exports = router;
