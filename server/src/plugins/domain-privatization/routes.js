const express = require('express');

function buildRouter(controller) {
  const router = express.Router();
  router.post('/quote', controller.quote);
  router.post('/placement', controller.placement);
  return router;
}

module.exports = { buildRouter };
