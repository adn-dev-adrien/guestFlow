const express = require('express');

// Static sub-paths come BEFORE the /:id routes.
function buildRouter(ctrl) {
  const router = express.Router();
  router.get('/', ctrl.list);
  router.get('/generate', ctrl.generate);
  router.get('/targets', ctrl.targets);
  router.post('/', ctrl.create);
  router.get('/:id/uses', ctrl.uses);
  router.post('/:id/uses/:useId/release', ctrl.releaseUse);
  router.put('/:id', ctrl.update);
  router.delete('/:id', ctrl.remove);
  return router;
}

module.exports = { buildRouter };
