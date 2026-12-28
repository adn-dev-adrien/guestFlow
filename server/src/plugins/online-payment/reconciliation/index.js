/**
 * Wires the bank reconciliation into the online-payment plugin (specs/accounting/qonto-bank-reconciliation.md):
 * tables, the 8-hour read job, the routes, the fiche block, the home subject and the data erasure.
 * Inert without a Qonto connection (rule 1).
 */

const sdk = require('../../sdk');
const express = require('express');
const { up, upV2, upV3, upV3b, upV4, upV5, upV6, upV7, upV8, upV9, upV10, upV11, TABLES } = require('./schema');
const { createBankTransactionsModel } = require('./bankTransactionsModel');
const { createReconciliationModel } = require('./reconciliationModel');
const { readTransactions } = require('./transactionsReader');
const { createFicheWriter } = require('./ficheWriter');
const { createReconciliationController } = require('./controller');
const { buildRouter } = require('./routes');
const { summarize, summarizeReserve } = require('./attention');
const { createSplitsModel } = require('./molliePaymentSplits');
const { createSettlementsModel } = require('./mollieSettlements');
const { createMollieStatements } = require('./mollieStatements');
const { createMollieConnection } = require('../mollieConnection');
const { createSaleInvoiceAttachments } = require('./saleInvoiceAttachments');

const READ_INTERVAL_MS = 8 * 60 * 60 * 1000;
const STATEMENTS_INTERVAL_MS = 60 * 60 * 1000;

function mountReconciliation(ctx, {
  store, attachPdf, companyName, issuer = () => null,
}) {
  ctx.migrations([{ name: 'reconciliation_v1', up }, { name: 'reconciliation_v2', up: upV2 }, { name: 'reconciliation_v3', up: upV3 }, { name: 'reconciliation_v3b', up: upV3b }, { name: 'reconciliation_v4', up: upV4 }, { name: 'reconciliation_v5', up: upV5 }, { name: 'reconciliation_v6', up: upV6 }, { name: 'reconciliation_v7', up: (db) => { upV7(db); } }, { name: 'reconciliation_v8', up: upV8 }, { name: 'reconciliation_v9', up: (db) => { upV9(db); } }, { name: 'reconciliation_v10', up: (db) => { upV10(db); } }, { name: 'reconciliation_v11', up: upV11 }]);

  let controller = null;
  let mollieConnection = null;
  let statements = null;
  const buildStatements = () => {
    if (!statements) {
      statements = createMollieStatements({
        db: ctx.db, settings: ctx.settings, qontoConnected: () => store.qontoConnected(),
        settlements: createSettlementsModel(ctx.db), splits: createSplitsModel(ctx.db), attachPdf, companyName,
      });
    }
    return statements;
  };
  // specs/accounting/online-sale-invoices.md rules 12-17 — the invoice of a sale paid online, joined to each credit that carries its money.
  let invoiceAttachments = null;
  const buildInvoiceAttachments = () => {
    if (!invoiceAttachments) invoiceAttachments = createSaleInvoiceAttachments({ db: ctx.db, issuer, invoiceOf: (linkId) => sdk.core.payments.invoiceOf(linkId) });
    return invoiceAttachments;
  };
  ctx.paymentCredits({
    creditsOf: (linkId) => buildInvoiceAttachments().creditsOf(linkId),
    attachmentView: (args) => buildInvoiceAttachments().attachmentView(args),
    attachToCredits: (args) => buildInvoiceAttachments().attachToCredits(args),
    attachInvoice: (args) => buildInvoiceAttachments().attachInvoice(args),
    attachToLedger: (args) => buildInvoiceAttachments().attachToLedger(args),
    ledgerAttachmentView: (args) => buildInvoiceAttachments().ledgerAttachmentView(args),
  });
  const build = () => {
    if (controller) return controller;
    const { withQonto } = sdk.coreModule('qonto').qontoService;
    const { resolveQontoConfig } = sdk.coreModule('qonto').qontoConfig;
    const { buildLedger } = sdk.coreModule('reservationLedger');
    const { parseGroup } = sdk.coreModule('arrivalPaymentGroup');
    const { applyPaymentMark, computePlatformCommission, takeBackRefusal } = sdk.coreModule('reservationPaymentMark');
    // specs/platforms/platform-host-statement-and-commission-vat.md rule 8 — the tax box adds to the host amount only where the platform reverses the tax.
    const platformsModel = sdk.coreModule('platformsModel');
    const statementCommission = ({ platform, touristTax, ...figures }) => computePlatformCommission({
      ...figures, touristTax: platformsModel.getTouristTaxCollection(platform) === 'platform_reversed' ? touristTax : 0,
    });
    const { platformDisplay } = sdk.coreModule('platformDisplay');
    const { getTodayIsoDate } = sdk.coreModule('reservationHelpers');
    const paymentLinks = sdk.coreModule('paymentLinksModel');
    const reservations = sdk.coreModule('reservationsModel');
    const installments = sdk.coreModule('installmentsModel').buildModel(ctx.db);

    const transactions = createBankTransactionsModel(ctx.db);
    const model = createReconciliationModel(ctx.db);
    const qonto = (fn) => withQonto({ settings: store, origin: 'reconciliation' }, fn);
    const writer = createFicheWriter({ model, applyPaymentMark, computePlatformCommission: statementCommission, reservations, installments, takeBackRefusal, db: ctx.db });
    const links = paymentLinks.buildModel(ctx.db);
    const settlements = createSettlementsModel(ctx.db);
    const mollie = createMollieConnection({
      settings: ctx.settings, db: ctx.db, settlements, afterSync: () => buildInvoiceAttachments().joinPending(),
    });
    controller = createReconciliationController({
      splits: createSplitsModel(ctx.db), mollieSettlements: settlements, mollie,
      db: ctx.db, settings: ctx.settings, transactions, model, writer, mollieStatements: buildStatements(),
      connected: () => store.qontoConnected(),
      qontoConfigured: () => resolveQontoConfig({ settings: store }).configured,
      withQonto: qonto,
      read: () => readTransactions({
        withQonto: qonto, model: transactions, settings: ctx.settings,
        startDate: String(ctx.settings.get('reconciliationStartDate') || getTodayIsoDate()),
      }),
      core: { buildLedger, parseGroup, listLinks: (id) => { try { return links.listForStay(id); } catch { return []; } }, listInstallments: (id) => installments.listFor(id), platformDisplay, todayIso: getTodayIsoDate },
    });
    mollieConnection = mollie;
    return controller;
  };

  const startDateIsSet = () => Boolean(ctx.settings.get('reconciliationStartDate'));

  ctx.mount('/api/payments/reconciliation', buildRouter({
    list: (...a) => build().list(...a), readNow: (...a) => build().readNow(...a), confirm: (...a) => build().confirm(...a),
    undo: (...a) => build().undo(...a), discard: (...a) => build().discard(...a), setOutside: (...a) => build().setOutside(...a),
    linkBatch: (...a) => build().linkBatch(...a), previewAllocation: (...a) => build().previewAllocation(...a),
    confirmAll: (...a) => build().confirmAll(...a), ficheCredits: (...a) => build().ficheCredits(...a),
    candidates: (...a) => build().candidates(...a), reserveAttention: () => build().reserveAttention(), bankAccounts: (...a) => build().bankAccounts(...a),
    confirmDevisMatch: (...a) => build().confirmDevisMatch(...a),
  }, {
    status: () => buildStatements().status(), pdf: (id) => buildStatements().pdf(id), retry: (id) => buildStatements().retry(id),
  }));

  // specs/payments/mollie-rolling-reserve-and-incoming-payments.md rule 15 — « Tester » on the optional Mollie account.
  const mollieRouter = express.Router();
  mollieRouter.post('/test', (req, res) => {
    build();
    Promise.resolve(mollieConnection.test({ token: req.body && typeof req.body.token === 'string' ? req.body.token : undefined }))
      .then((answer) => res.status(answer.status).json(answer.body))
      .catch(() => res.status(500).json({ ok: false, settlements: 0, error: 'Erreur interne du test Mollie.' }));
  });
  ctx.mount('/api/plugins/online-payment/mollie', mollieRouter);

  ctx.reservationBlock('online-payment', (reservation) => build().buildFicheBlock(reservation));
  // Rules 18, 23, 28 (SDK 2.29.0) — what the plugin tells the core about the money still to arrive.
  ctx.ledgerBankTranches(({ reservationId }) => build().ledgerTranches(reservationId));
  // payment-row-status rules 6-11 — the colour of a paid row: attendu en banque, rapproché, or a gap.
  ctx.ledgerBankStates(({ reservationId }) => build().ledgerBankStates(reservationId), { watches: (dayIso) => build().watchesDay(dayIso) });
  ctx.incomingPayments(({ recent }) => build().incomingItems({ recent }));
  ctx.journalEntries(({ from, to }) => build().journal({ from, to }));
  // Rule 1 — the split is made when the payment is seen paid, so a later change of the settings never moves it.
  ctx.events.on('reservation.paid', () => { if (startDateIsSet()) build().syncSplits(); });
  // specs/payments/quote-full-or-installments.md rule 27 — the morning read and automatic reconciliation, awaited by the 08:00 pass before the installment mails.
  ctx.events.on('morning.before-notices', async () => {
    try { await build().runJob(); } catch (err) { ctx.log.error('morning reconciliation read error:', err && err.message ? err.message : err); }
  });
  ctx.events.on('platform-penalty.changed', ({ reservationId }) => build().afterPenalty(reservationId));
  ctx.paymentDeadlineDecorator((rows) => build().decorateDeadlines(rows));

  ctx.jobs.every({
    name: 'bank-reconciliation-read',
    intervalMs: READ_INTERVAL_MS,
    bootDelayMs: 4 * 60 * 1000,
    run: async () => {
      try {
        await build().runJob();
      } catch (err) {
        ctx.log.error('reconciliation read error:', err && err.message ? err.message : err);
      }
    },
  });

  // specs/accounting/mollie-settlement-receipts.md rule 8 — the statements of the Mollie credits, hourly, once the settlements are read.
  ctx.jobs.every({
    name: 'mollie-statements',
    intervalMs: STATEMENTS_INTERVAL_MS,
    bootDelayMs: 7 * 60 * 1000,
    run: async () => {
      try {
        await buildStatements().runJob();
      } catch (err) {
        ctx.log.error('Mollie statements error:', err && err.message ? err.message : err);
      }
    },
  });

  // Rule 14 — the invoices issued after their settlement was read are joined here; each credit is joined once.
  ctx.jobs.every({
    name: 'sale-invoice-attachments',
    intervalMs: STATEMENTS_INTERVAL_MS,
    bootDelayMs: 9 * 60 * 1000,
    run: async () => {
      try {
        await buildInvoiceAttachments().joinPending();
      } catch (err) {
        ctx.log.error('sale invoice attachments error:', err && err.message ? err.message : err);
      }
    },
  });

  ctx.attention({
    key: 'bank-reconciliation', rank: 55, summarize,
    handler: (req, res) => res.json(build().attention()),
  });
  // Rule 13 — a reserve whose window has passed without a credit.
  ctx.attention({
    key: 'mollie-reserve-late', rank: 56, summarize: summarizeReserve,
    handler: (req, res) => res.json(build().reserveAttention()),
  });

  return { tables: TABLES, describe: () => build().describeData() };
}

module.exports = { mountReconciliation, READ_INTERVAL_MS };
