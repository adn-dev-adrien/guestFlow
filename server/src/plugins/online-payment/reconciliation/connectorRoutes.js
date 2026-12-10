/**
 * `GET /connector/accounting/v1/receipts?month=YYYY-MM` (specs/accounting/accounting-receipts-connector.md §3.A): the Qonto tool's
 * read-only export of the month's bank credits. Authentication comes first, so an unauthenticated caller learns nothing about the route.
 */

const express = require('express');
const sdk = require('../../sdk');
const { createReceiptsExportReader } = require('./receiptsExportReader');
const { buildReceiptsExport } = require('./receiptsExport');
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

function buildConnectorRouter({ limiter, requireConnector, read, now = () => new Date() }) {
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
  });
}

module.exports = { buildConnectorRouter, buildReceiptsConnector, validMonth };
