// Welcome pack applied by the reservation form on own-channel bookings (specs/options/welcome-pack-auto-options.md §4.3).
// Mounted on /api/properties: the path stays the property's, the pack is the reservations domain's.
const router = require('express').Router();
const welcomePack = require('../controllers/welcomePackController');

router.get('/:id/welcome-pack', welcomePack.forProperty);

module.exports = router;
