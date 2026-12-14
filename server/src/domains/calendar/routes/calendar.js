const router = require('express').Router();
const ctrl = require('../controllers/calendarController');

router.get('/', ctrl.range);
router.get('/stamps', ctrl.stamps);

module.exports = router;
