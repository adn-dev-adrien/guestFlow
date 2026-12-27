const router = require('express').Router();
const ctrl = require('../controllers/operatorAbsencesController');

router.get('/', ctrl.list);
router.get('/conflicts', ctrl.conflicts);
router.get('/wording', ctrl.wording);
router.post('/', ctrl.create);
router.put('/:id', ctrl.update);
router.delete('/:id', ctrl.delete);

module.exports = router;
