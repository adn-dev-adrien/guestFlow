/**
 * `GET /connector/accounting/v1/receipts?month=YYYY-MM` (specs/accounting/accounting-receipts-connector.md §3.A): the Qonto tool's
 * read-only export of the month's bank credits, and `GET /connector/accounting/v1/sales?month=YYYY-MM`
 * (specs/accounting/accounting-sales-connector.md §3.A): the month's sales journal. Authentication comes first, so an unauthenticated
 * caller learns nothing about either route.
 */

const express = require('express');
const sdk = require('../../sdk');
const { createReceiptsExportReader } = require('./receiptsExportReader');
const { buildReceiptsExport } = require('./receiptsExport');
const { createSalesExportReader } = require('./salesExportReader');
const { buildSalesExport } = require('./salesExport');
const { parisMonthOf } = require('./dates');

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

const invalidMonth = (res) => res.status(400).json({
  error: { code: 'INVALID_MONTH', message: 'Le paramètre month doit être un mois AAAA-MM, au plus le mois en cours.' },
});

/** A month that is well formed, from 2000, and not after the current Paris month. */
function validMonth(value, now) {
  if (typeof value !== 'string') return null;
  const found = MONTH.exec(value);
  if (!found || Number(found[1]) < 2000) return null;
  return value <= parisMonthOf(now.toISOString()) ? value : null;
}

const journalUnavailable = (res) => res.status(503).json({
  error: { code: 'JOURNAL_UNAVAILABLE', message: 'Le journal comptable n’est pas disponible : l’export comptable est désactivé.' },
});

function buildConnectorRouter({ limiter, requireConnector, read, readSales = null, now = () => new Date(), log = console.error }) {
  const router = express.Router();
  router.use(limiter);
  router.use(requireConnector);
  router.get('/receipts', (req, res, next) => {
    const month = validMonth(req.query.month, now());
    if (!month) return invalidMonth(res);
    try {
      return res.json(buildReceiptsExport(read(month), now()));
    } catch (err) {
      return next(err);
    }
  });
  router.get('/sales', (req, res, next) => {
    const month = validMonth(req.query.month, now());
    if (!month) return invalidMonth(res);
    try {
      const found = readSales ? readSales(month) : { unavailable: true };
      if (found.unavailable) return journalUnavailable(res);
      if (found.refusal) return res.status(found.refusal.status).json(found.refusal.body);
      return res.json(buildSalesExport({ month, entries: found.entries, log }));
    } catch (err) {
      return next(err);
    }
  });
  return router;
}

/** The core's readings the receipts of a stay are built from, resolved on first use (the plugins register while the core is still booting). */
function coreReadings(db) {
  let links = null;
  let installments = null;
  return {
    buildLedger: (...args) => sdk.coreModule('reservationLedger').buildLedger(...args),
    parseGroup: (...args) => sdk.coreModule('arrivalPaymentGroup').parseGroup(...args),
    listLinks: (id) => {
      if (!links) links = sdk.coreModule('paymentLinksModel').buildModel(db);
      try { return links.listForStay(id); } catch { return []; }
    },
    listInstallments: (id) => {
      if (!installments) installments = sdk.coreModule('installmentsModel').buildModel(db);
      return installments.listFor(id);
    },
    ledgerInvoiceNumbers: (id) => sdk.core.payments.ledgerInvoiceNumbers(id),
    ledgerInvoiceDays: (id) => sdk.core.payments.ledgerInvoiceDays(id),
    listStandaloneSales: (range) => sdk.coreModule('standaloneSales').list(range),
    todayIso: () => sdk.coreModule('reservationHelpers').getTodayIsoDate(),
  };
}

/**
 * The connector as the plugin mounts it: its own two secrets, the shared public limiter, the stored data it reads. A reader lives for one
 * call only: it caches what it reads, and a later call must see what changed since.
 */
function buildReceiptsConnector({ db, settings }) {
  const { buildRequireSignedConnector } = sdk.middleware.signedConnector;
  const core = coreReadings(db);
  return buildConnectorRouter({
    limiter: sdk.middleware.publicApiLimiter,
    requireConnector: buildRequireSignedConnector({
      readSecrets: (env) => ({ key: env.ACCOUNTING_API_KEY, secret: env.ACCOUNTING_SIGNING_SECRET }),
      timestampHeader: 'x-accounting-timestamp', signatureHeader: 'x-accounting-signature',
    }),
    read: (month) => createReceiptsExportReader({ db, settings, core, journal: () => sdk.core.accountingJournal() }).read(month),
    readSales: (month) => createSalesExportReader({ db, settings, core, journal: () => sdk.core.accountingJournal() }).read(month),
  });
}

module.exports = { buildConnectorRouter, buildReceiptsConnector, validMonth };
