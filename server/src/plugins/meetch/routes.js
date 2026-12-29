/**
 * Meetch routes (specs/plugins/meetch-cancellation-insurance.md §4.4). Thin: every handler delegates to the plugin
 * controller. Auth is the global `/api` requireAuth + the deny-by-default role guard (admin-only).
 */

const express = require('express');

const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((err) => {
  console.error('[meetch] route error:', err);
  if (!res.headersSent) res.status(500).json({ error: 'Erreur interne Meetch.' });
});

// `controller()` returns the plugin's controller, built on first use.
function buildRouter(controller) {
  const router = express.Router();
  router.get('/settings', wrap((req, res) => controller().getSettings(req, res)));
  router.put('/settings', wrap((req, res) => controller().updateSettings(req, res)));
  router.post('/test-connection', wrap((req, res) => controller().testConnection(req, res)));
  router.put('/product', wrap((req, res) => controller().selectProduct(req, res)));
  router.post('/reservations/:id/retry', wrap((req, res) => controller().retry(req, res)));
  router.post('/reservations/:id/refundable-amount', wrap((req, res) => controller().refundableAmount(req, res)));
  router.post('/reservations/:id/cancel', wrap((req, res) => controller().cancel(req, res)));
  return router;
}

module.exports = { buildRouter };
