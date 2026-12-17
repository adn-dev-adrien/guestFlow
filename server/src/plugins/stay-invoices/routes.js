/**
 * The fiche endpoints of the stay invoices (specs/accounting/stay-invoices.md § 4.3). Thin: every handler finds the invoice of a payment row and delegates to the plugin.
 * Auth is the global `/api` requireAuth and the deny-by-default role guard.
 */

const express = require('express');

const fail = (res, result) => res.status(result.status).json({ error: result.error, code: result.code });
const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((err) => {
  console.error('[stay-invoices] route error:', err); // eslint-disable-line no-console
  if (!res.headersSent) res.status(500).json({ error: 'Erreur interne.' });
});

function buildRouter({ model, invoicing, mailer }) {
  const router = express.Router();
  const rowOf = (req) => model.activeOf(Number(req.params.reservationId), String(req.params.ledgerKey));
  const withRow = (handler) => wrap(async (req, res) => {
    const row = rowOf(req);
    if (!row || !row.qontoInvoiceId) return fail(res, { status: 404, code: 'NO_INVOICE', error: 'Pas de facture.' });
    return handler(req, res, row);
  });
  const body = (req) => (req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {});

  router.post('/:reservationId/:ledgerKey/issue', wrap(async (req, res) => {
    const result = await invoicing.issue(Number(req.params.reservationId), String(req.params.ledgerKey));
    return result.error ? fail(res, result) : res.json({ ok: true, invoice: result.invoice });
  }));
  router.post('/:reservationId/:ledgerKey/attach', wrap(async (req, res) => {
    const result = await invoicing.attach(Number(req.params.reservationId), String(req.params.ledgerKey));
    return result.error ? fail(res, result) : res.json({ ok: true, attachment: result.attachment });
  }));
  router.get('/:reservationId/:ledgerKey/pdf', withRow(async (req, res, row) => {
    const result = await invoicing.pdfOf(row);
    if (result.error) return fail(res, result);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${result.fileName}"`, 'Cache-Control': 'private, no-store' });
    return res.send(Buffer.from(result.bytes));
  }));
  router.get('/:reservationId/:ledgerKey/app-url', withRow(async (req, res, row) => {
    const result = await invoicing.appUrlOf(row);
    return result.error ? fail(res, result) : res.json({ url: result.url });
  }));
  router.post('/:reservationId/:ledgerKey/mail/preview', withRow(async (req, res, row) => {
    const { status, body: answer } = await mailer.preview(row.id, body(req));
    return res.status(status).json(answer);
  }));
  router.post('/:reservationId/:ledgerKey/mail', withRow(async (req, res, row) => {
    const { status, body: answer } = await mailer.send(row.id, body(req));
    return res.status(status).json(answer);
  }));
  return router;
}

module.exports = { buildRouter };
