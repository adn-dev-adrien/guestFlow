/**
 * Gift vouchers (specs/gift-vouchers/gift-vouchers.md, specs/gift-vouchers/gift-voucher-campaigns.md). Owns `/public/v1/gift-vouchers/**`, `/api/gift-vouchers/**`, its tables and
 * its settings. Nothing in the core behaves differently while it is absent (rule 1); a voucher is an amount in euros
 * whose balance is the sum of its ledger (rules 5, 11), sold from a campaign — a free amount for a stay, or a composed content.
 */

const sdk = require('../sdk');
const { MIGRATIONS, TABLES } = require('./migrations');
const settings = require('./settings');
const rules = require('./voucherRules');
const createVouchersModel = require('./models/vouchersModel');
const createOrdersModel = require('./models/ordersModel');
const createMovementsModel = require('./models/movementsModel');
const createChecksModel = require('./models/checksModel');
const { createIssuance } = require('./issuance');
const createCampaignsModel = require('./models/campaignsModel');
const translationKeys = require('./translationKeys');
const { createCatalogueView } = require('./catalogueView');
const { createOfferService } = require('./offerService');
const { createSiteVisual } = require('./siteVisual');
const { createCardBack } = require('./cardBack');
const { createCheckLimits } = require('./rateLimiters');
const { createProof } = require('./proof');
const { createReceipt } = require('./receipt');
const { createBooks } = require('./books');
const { createFinanceActivity } = require('./financeActivity');
const { createClientPurchases } = require('./clientPurchases');
const { createVoucherInvoicing } = require('./invoicing');
const { createVoucherInvoiceMail, KIND: INVOICE_MAIL_KIND } = require('./invoiceMail');
const { createOrderPaid, SOURCE, USE_SOURCE } = require('./orderPaid');
const createVisualsModel = require('./models/visualsModel');
const createRefundsModel = require('./models/refundsModel');
const createUsesModel = require('./models/usesModel');
const createUnusedModel = require('./models/unusedModel');
const { createUseService } = require('./useService');
const { createDocuments } = require('./documents');
const { createRecipe } = require('./recipe');
const images = require('./visualImages');
const { townOf, departmentOf, logoOf } = require('./companyProfile');
const { CHANNEL: ONLINE_SALES_CHANNEL, CHANNEL_LABEL: ONLINE_SALES_LABEL } = require('./voucherNotices');
const { createRedemption, SOURCE: PREPAID_SOURCE, LABEL: PREPAID_LABEL } = require('./redemption');
const { buildStayController } = require('./controllers/stayController');
const { buildAdminController } = require('./controllers/adminController');
const { buildPublicCheckController } = require('./controllers/publicCheckController');
const { buildPublicOrdersController } = require('./controllers/publicOrdersController');
const { buildPublicUseController } = require('./controllers/publicUseController');
const { buildCampaignsController, receiveRecipe } = require('./controllers/campaignsController');
const { buildVisualsController, receive: receiveVisual } = require('./controllers/visualsController');
const { buildAdminRouter } = require('./routes/admin');
const { buildPublicRouter } = require('./routes/public');

const id = 'gift-vouchers';
const PEPPER_NAME = 'GIFT_VOUCHER_PEPPER';
const PUSH_CHANNEL = 'gift-voucher-checks';
const DAY_MS = 24 * 60 * 60 * 1000;
const RECEIPT_RETRY_MS = 15 * 60 * 1000;
const HOLD_CHECK_MS = 60 * 60 * 1000;
const ERASE_REFUSAL = 'Des bons ont encore un solde : les annuler ou attendre leur expiration avant d’effacer les données.';
const PAUSED_ITEM = Object.freeze({
  title: 'Vérification des bons cadeaux suspendue',
  detail: 'Trop d’essais de codes en une heure : les vérifications publiques sont refusées pendant 30 minutes.',
});

/** A suite that states no terms: nothing is published, so nothing is asked and nothing recorded. */
const NO_TERMS = Object.freeze({ current: () => null, requireAccepted: () => null, accept: () => null });

const once = (build) => {
  let built = null;
  return () => {
    if (built === null) built = build();
    return built;
  };
};

/** The plugin's settings for a suite: the declared defaults, then what the suite writes. */
function memorySettings(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    get: (key) => (values.has(key) ? values.get(key) : (settings.DECLARED.find((d) => d.key === key) || {}).default ?? null),
    set: (key, value) => { values.set(key, value); },
  };
}

/** Rule 32 — a pepper that is gone while vouchers exist is never drawn again: the plugin refuses to register. */
function assertPepperKept({ hasVouchers, env = process.env }) {
  if (String(env.GIFT_VOUCHER_PEPPER || '').trim() || !hasVouchers()) return;
  throw new Error(`gift-vouchers: ${PEPPER_NAME} is missing from .env.local while vouchers exist; restore it from the backup (a new one would make every issued code unverifiable)`);
}

function tableHasRows(db) {
  try {
    return typeof db.prepare('SELECT 1 FROM gift_vouchers LIMIT 1').get() === 'object';
  } catch {
    return false;
  }
}

/** The home's « À traiter » item while the public checks are paused (rule 33). */
const summarizeChecks = (payload) => (payload && payload.paused ? { count: 1, ...PAUSED_ITEM, severity: 'warning' } : null);

/** A user's display name from the core `users` table (a read); null when there is no such user or table. */
function userNameFrom(db) {
  return (id) => {
    try {
      const row = db.prepare('SELECT firstName, lastName, email FROM read_users WHERE id = ?').get(id);
      if (!row) return null;
      return [row.firstName, row.lastName].filter(Boolean).join(' ').trim() || row.email || null;
    } catch {
      return null;
    }
  };
}

function buildGiftVouchersApi({
  db, pepper, encrypt, decrypt, settingsStore = () => memorySettings(), now = () => new Date(), quote, pow, powSecret, guard,
  sendTemplate, paymentMethods, userName = userNameFrom(db), companyName, pageUrl, terms = NO_TERMS, onlineSaleAvailable = () => false,
  filesDir = () => { throw new Error('gift-vouchers: no folder for the visuals'); }, company = async () => ({ name: companyName(), town: '', website: siteOrigin(), logo: null }),
  linkBase = () => settingsStore().get('linkBase') || settings.DEFAULT_LINK_BASE,
  payments, siteOrigin = () => '', limiters = {}, isConverted = () => false, stayOf = () => null, collectedCents = () => 0, receipts = null,
  randomBytes, onCheckLimitsTrip = () => {}, notify = () => {}, transaction = (fn) => db.transaction(fn)(), issuers, corePayments,
  // The engine and the catalogue the campaigns are priced and picked from: the core's, unless a suite stands in.
  engine = { quote: (request) => sdk.coreModule('standaloneSale').quote(request) },
  catalogue = createCatalogueView({ db, articles: sdk.coreModule('articles') }),
  // The outside bookings of the resource's plugin (free slots, a 15-minute hold, a booking), asked for each time: null while that plugin is off.
  resources = () => sdk.core.resourceBookingOffer(),
  address = () => '',
  invoiceWaitMs = undefined,
  invoiceEveryMs = undefined,
}) {
  const vouchers = createVouchersModel(db);
  const orders = createOrdersModel(db, { now });
  const movements = createMovementsModel(db, { now });
  const checks = createChecksModel(db, { now });
  const campaigns = createCampaignsModel(db, { now });
  const visuals = createVisualsModel(db, { now });
  const refunds = createRefundsModel(db, { now });
  const uses = createUsesModel(db, { now });
  const unused = createUnusedModel(db, { now });
  const issuance = createIssuance({
    db, vouchers, orders, movements, campaigns, visuals, pepper, encrypt, now, randomBytes,
  });
  const checkLimits = createCheckLimits({ checks, now, onTrip: onCheckLimitsTrip });
  const offerService = createOfferService({
    campaigns, orders, issuance, catalogue, engine, quoteStay: quote, payments, transaction, visuals, vouchers, now, resources, notify, sendTemplate,
  });
  const documents = createDocuments({
    visuals, campaigns, filesDir, company, linkBase, decrypt,
  });
  const recipe = createRecipe({
    campaigns, catalogue, visuals, filesDir, transaction,
  });
  const respond = sdk.coreModule('publicHttp');
  const ipOf = (req) => pow.ipKeyOf(req.visitor && req.visitor.ip ? req.visitor.ip : req.ip) || 'unknown';

  const receipt = createReceipt({
    vouchers, orders, movements, campaigns, documents, decrypt, transaction, sendTemplate, pageUrl, notify, now, invoiceFile: (voucher) => invoicing.invoiceFile(voucher.id),
  });
  const books = createBooks({ vouchers, refunds });
  // specs/accounting/online-sale-invoices.md — the Qonto invoice of each voucher sold, and its e-mail.
  const invoicing = createVoucherInvoicing({
    db, vouchers, movements, campaigns, now, issuers, payments: corePayments && (() => corePayments),
  });
  const invoiceMail = createVoucherInvoiceMail({ vouchers, campaigns, invoicing, sendTemplate });
  const proof = createProof({ pow, secret: powSecret });
  const check = buildPublicCheckController({
    vouchers, checks, limits: checkLimits, pepper, proof, ipOf, now, respond,
  });
  const redemption = createRedemption({
    db,
    vouchers,
    movements,
    checks,
    limits: checkLimits,
    pepper,
    ipOf: (visitor) => pow.ipKeyOf(visitor.ip) || 'unknown',
    resourceName: (id) => (catalogue.element(`resource:${id}`) || {}).label || null,
    now,
    transaction,
  });
  const useService = createUseService({
    db, vouchers, campaigns, redemption, uses, unused, catalogue, engine, resources, terms, payments, sendTemplate, address, companyName, durationText: offerService.durationText, basketSource: USE_SOURCE, prepaidSource: PREPAID_SOURCE, prepaidLabel: PREPAID_LABEL, notify, now, transaction,
    saleCancelled: (saleId) => { const sale = saleId ? db.prepare('SELECT cancelledAt FROM standalone_sales WHERE id = ?').get(saleId) : null; return !sale || Boolean(sale.cancelledAt); },
    drinkRef: () => String(settingsStore().get('leftoverDrinkArticleRef') || ''),
  });
  const use = buildPublicUseController({
    useService, proof, respond, siteOrigin,
  });
  const admin = buildAdminController({
    orders, vouchers, movements, refunds, redemption, documents, offerService, campaigns, transaction, paymentMethods, userName, decrypt, receipt, sendTemplate, now, terms, siteOrigin, uses, unused, lapseUses: (id) => useService.lapseVoucher(id), invoicing, invoiceMail, isConverted, quoteNumberOf: (id) => (stayOf(id) || {}).devisNumber || null,
  });
  const campaignsAdmin = buildCampaignsController({
    campaigns, catalogue, offerService, visuals, documents, recipe, linkBase, paymentMethods,
    stayVatRate: () => { const block = sdk.coreModule('vatRegimeModel').inForceBlock(db); return block ? block.rate : 0; },
  });
  const visualsAdmin = buildVisualsController({ visuals, filesDir, now });
  const stays = buildStayController({
    vouchers, movements, redemption, pepper, transaction, stayOf, collectedCents, receipts, now,
  });
  const orderPaid = createOrderPaid({
    orders, movements, issuance, receipt, terms, vouchers, campaigns, notify, invoicing, invoiceWaitMs, invoiceEveryMs,
  });
  const offer = buildPublicOrdersController({
    onFreeIssued: (voucherId) => orderPaid.afterIssued(voucherId),
    offerService, terms, available: onlineSaleAvailable, brand: companyName, respond, orders, vouchers, proof, pepper, ipOf, payments, siteOrigin,
    decrypt, documents, campaigns, siteVisual: createSiteVisual({ campaigns, visuals, filesDir }),
    cardBack: createCardBack({
      company, linkBase, baseContents: offerService.baseContents, now, closingLine: () => String(settingsStore().get('backClosingLine') || ''),
    }),
    pageUrl, now,
  });

  return {
    adminRouter: buildAdminRouter({
      admin, stays, campaigns: campaignsAdmin, visuals: visualsAdmin, receiveVisual, receiveRecipe,
    }),
    publicRouter: buildPublicRouter({
      guard, offer, check, use, limiters,
    }),
    vouchers,
    orders,
    movements,
    checks,
    campaigns,
    visuals,
    refunds,
    documents,
    recipe,
    offerService,
    catalogue,
    issuance,
    receipt,
    orderPaid,
    invoicing,
    invoiceMail,
    checkLimits,
    salesBetween: (window) => books.salesBetween(window),
    financeActivity: createFinanceActivity({ books, db }),
    purgeStaleOrders: () => orders.purgeStalePending(),
    retryReceipts: () => receipt.retryPending(),
    purgeOldChecks: () => checks.purgeOld(),
    purgeVisuals: () => {
      const today = rules.parisDate(now());
      const stale = visuals.purgeable(today);
      stale.forEach((version) => { images.remove(filesDir(), version.path); visuals.markPurged(version.id); });
      return stale.length;
    },
    releaseLapsedHolds: () => redemption.releaseLapsed({ isConverted }),
    lapseUses: () => useService.lapseDue(),
    useService,
    resend: { receipt: admin.resendReceipt, link: admin.resendPaymentLink },
    uses,
    unused,
    redemption,
    stays,
    attention: { handler: (req, res) => res.json({ paused: checkLimits.isPaused() }), summarize: summarizeChecks },
  };
}

function register(ctx) {
  assertPepperKept({ hasVouchers: () => tableHasRows(ctx.db) });
  ctx.migrations([...MIGRATIONS]);
  ctx.absenceWording(require('./absenceWording'));
  ctx.pushChannel({ key: PUSH_CHANNEL, label: 'Bons cadeaux : vérifications suspendues' });
  ctx.pushChannel({ key: ONLINE_SALES_CHANNEL, label: ONLINE_SALES_LABEL, shared: true });
  // specs/gift-vouchers/gift-voucher-titles-translated.md rule 6 — the campaign names, translated in the core's catalogue file.
  ctx.translationSource({
    kind: translationKeys.KIND,
    label: translationKeys.KIND_LABEL,
    collect: () => createCampaignsModel(ctx.db).titles().map((c) => ({ key: translationKeys.campaignTitleKey(c.id), text: c.title })),
  });

  const encryption = sdk.coreModule('encryption');
  const settingsModel = () => sdk.coreModule('settingsModel');
  const siteOrigin = () => settingsModel().publicSiteOrigin();
  const pageUrl = () => String(ctx.settings.get('pageUrl') || '').trim() || siteOrigin();
  /** Rule 50 — what a printed card says of the company, from the company settings. */
  const companyForPrint = async () => {
    const stored = settingsModel().read();
    return {
      name: String(stored.companyName || '').trim() || 'GuestFlow',
      town: townOf(stored.companyAddress),
      department: departmentOf(stored.companyAddress),
      phone: String(stored.companyPhone || '').trim(),
      email: String(stored.companyEmail || '').trim(),
      website: siteOrigin(),
      logo: await logoOf(stored.companyLogoPath, sdk.coreModule('instancePaths').uploadsDir()),
      closingLine: String(ctx.settings.get('backClosingLine') || ''),
    };
  };

  // Built on first use: the tables exist only once the plugin is installed, and a suite registers it with no database.
  let built = null;
  const buildApi = () => buildGiftVouchersApi({
    db: ctx.db,
    pepper: once(() => sdk.secrets.getOrCreate(PEPPER_NAME, 32)),
    encrypt: encryption.encrypt,
    decrypt: encryption.safeDecrypt,
    settingsStore: () => ctx.settings,
    quote: (stay) => {
      const input = {
        propertyId: stay.propertyId, startDate: stay.startDate, endDate: stay.endDate, adults: stay.adults, children: 0, teens: 0, babies: 0, babyBeds: 0, options: [], resources: [],
      };
      return sdk.coreModule('directQuote').buildEngineQuote(input);
    },
    pow: sdk.proofOfWork,
    powSecret: () => sdk.secrets.getOrCreate(sdk.proofOfWork.SECRET_NAME, 32),
    guard: sdk.middleware.publicApi,
    sendTemplate: (mail) => ctx.mail.sendTemplate(mail),
    paymentMethods: () => sdk.coreModule('paymentTenders').METHODS.map(({ value, label }) => ({ value, label })),
    payments: {
      saleLink: (sale, options) => sdk.core.payments.saleLink({ source: SOURCE, ...sale }, options),
      refreshLink: (linkId) => sdk.core.payments.refreshBasketLink(linkId),
      withdrawLink: (linkId) => sdk.core.payments.withdrawBasketLink(linkId),
    },
    siteOrigin,
    stayOf: (id) => sdk.coreModule('reservationsModel').getRow(Number(id)) || null,
    isConverted: (devisId) => {
      const quote = sdk.coreModule('reservationsModel').getRow(Number(devisId));
      return Boolean(quote && (quote.kind !== 'devis' || quote.convertedReservationId));
    },
    collectedCents: (stay) => Math.round(sdk.coreModule('reservationSettlement').comptaCollected(stay) * 100),
    receipts: {
      receivedOn: (stayId) => sdk.coreModule('prepaidReceipts').receivedOn(ctx.db, stayId, PREPAID_SOURCE),
      owedCentsOn: (stayId) => sdk.coreModule('prepaidReceipts').owedCentsOn(ctx.db, stayId),
      recordOnStay: (args) => sdk.coreModule('prepaidReceipts').recordOnStay({ database: ctx.db, ...args }),
      undoOnStay: (args) => sdk.coreModule('prepaidReceipts').undoOnStay({ database: ctx.db, ...args }),
    },
    limiters: {
      payStart: sdk.coreModule('rateLimiters').paymentStartLimiter,
      status: sdk.coreModule('rateLimiters').paymentStatusLimiter,
    },
    onlineSaleAvailable: () => Boolean(sdk.coreModule('paymentProviders').active()),
    address: () => sdk.core.settings.companyAddress(),
    companyName: () => String(settingsModel().read().companyName || '').trim() || 'GuestFlow',
    pageUrl,
    terms: ctx.terms,
    filesDir: () => ctx.dataDir,
    company: companyForPrint,
    linkBase: () => String(ctx.settings.get('linkBase') || '').trim() || settings.DEFAULT_LINK_BASE,
    // Rule 23 — a voucher paid by a customer, a session booked with one, a payment to refund: told to the operator, best effort.
    notify: (notice) => {
      Promise.resolve().then(() => sdk.coreModule('notificationService').notifyOperator(notice)).catch(() => {});
    },
    onCheckLimitsTrip: ({ failed }) => {
      ctx.log.warn(`public code checks paused: ${failed} failed checks in an hour`);
      Promise.resolve().then(() => sdk.coreModule('pushService').sendToPref(PUSH_CHANNEL, {
        title: PAUSED_ITEM.title, body: PAUSED_ITEM.detail, url: '/bons-cadeaux',
      })).catch(() => {});
    },
  });

  const api = () => {
    if (!built) built = buildApi();
    return built;
  };

  ctx.settings.declare(settings.declared(() => api().catalogue));
  ctx.setupStatus(() => (pageUrl() ? null : 'adresse de la page du bon à renseigner'));
  ctx.mount('/public/v1/gift-vouchers', (req, res, next) => api().publicRouter(req, res, next), { public: true });
  ctx.mount('/api/gift-vouchers', (req, res, next) => api().adminRouter(req, res, next));
  ctx.attention({
    key: 'gift-voucher-checks',
    rank: 30,
    handler: (req, res) => api().attention.handler(req, res),
    summarize: (payload) => summarizeChecks(payload),
  });
  // specs/emails/outside-stay-email-log.md rules 9-10 — « Renvoyer » of the e-mail history: this plugin sends its own three kinds again, with the data as they stand.
  ctx.mail.onResend('voucher-receipt', (args) => api().resend.receipt(args));
  ctx.mail.onResend('voucher-link', (args) => api().resend.link(args));
  ctx.mail.onResend('voucher-use', (args) => api().useService.resendConfirmation(args));
  // specs/emails/stay-confirmation-calendar-invitation.md rules 9-10 — the notice of a cancelled « Mon bain » session: sent through here from the deletion of its booking, and by « Renvoyer ».
  ctx.mail.onResend('voucher-use-cancellation', (args) => api().useService.sendCancellation(args));
  ctx.mail.onResend(INVOICE_MAIL_KIND, (args) => api().invoiceMail.resend(args));
  // specs/accounting/online-sale-invoices.md rule 14 — the invoice of the voucher a payment link paid, so the provider joins its PDF to the credits.
  ctx.saleInvoices((args) => (tableHasRows(ctx.db) ? api().invoicing.invoiceOfLink(args) : null));
  // specs/site/promo-codes.md rules 2, 13, 19 (SDK 2.78.0) — what a promo code may discount here: the content vouchers, per campaign (read live). An amount voucher never takes a code.
  ctx.promoTarget({
    kind: 'voucher',
    label: 'Bons cadeaux',
    items: () => createCampaignsModel(ctx.db).list().filter((campaign) => campaign.kind === 'resource').map((campaign) => ({ id: campaign.id, label: campaign.name || campaign.title })),
    // Rule 9 — an order holds its use while it exists: an unpaid one is purged after 7 days (rule 18), and an order gone while this plugin's peer was off gives it back too.
    stillHeld: (ref) => Boolean(ctx.db.prepare('SELECT 1 FROM gift_voucher_orders WHERE id = ?').get(Number(String(ref).replace(/^voucher:/, '')))),
  });
  ctx.paymentBasket({ source: SOURCE, paid: (event) => api().orderPaid(event) });
  // Rule 29 — the remainder of a session booked with a voucher: on the bank's word, the slot is booked and the voucher settled, or the money is flagged « à rembourser » on its link.
  ctx.paymentBasket({
    source: USE_SOURCE,
    paid: (event) => api().useService.paid(event),
    labels: { refundOne: 'Séance à rembourser', refundMany: 'Séances à rembourser' },
  });
  // Rules 43-44 — each voucher sold is a sale of the books, HT + VAT at its frozen rate.
  ctx.standaloneSales((window) => (tableHasRows(ctx.db) ? api().salesBetween(window) : []));
  // Rules 23-25 of specs/accounting/finance-internal-cash-and-plugin-activity.md — the vouchers sold, as a card beside the logements in the Suivi financier.
  ctx.financeActivity((window) => (tableHasRows(ctx.db) ? api().financeActivity(window) : []));
  // specs/clients/client-purchases-and-merge.md rules 2, 17 — the vouchers a client bought, matched by e-mail, on the client sheet's « Achats ».
  ctx.clientPurchases((args) => createClientPurchases(ctx.db)(args), { afterOthers: true });
  // Rules 36-39 — the voucher as a means of payment on a booking: the core holds, prices and settles through these four calls.
  ctx.prepaid({
    source: PREPAID_SOURCE,
    label: PREPAID_LABEL,
    apply: (args) => api().redemption.apply(args),
    held: (devisId) => api().redemption.held(devisId),
    settle: (args) => api().redemption.settle(args),
    release: (args) => api().redemption.release(args),
    reclaim: (args) => api().redemption.reclaim(args),
    unused: (args) => api().useService.traceUnused(args),
    includedTitle: 'Compris dans le bon cadeau',
    paidMark: 'Réglé par bon',
  });
  ctx.events.on('pricing.changed', () => { if (built) built.offerService.invalidateIdeas(); });

  ctx.jobs.every({
    name: 'pending-orders-purge', intervalMs: DAY_MS, bootDelayMs: 300 * 1000, run: async () => { api().purgeStaleOrders(); },
  });
  // Rule 6 — the invoices still to issue, a desk card payment waiting for its batch, the invoices cancelled by hand in Qonto.
  ctx.jobs.every({
    name: 'gift-voucher-invoices-watch', intervalMs: HOLD_CHECK_MS, bootDelayMs: 310 * 1000, run: async () => { await api().invoicing.watch(); },
  });
  ctx.jobs.every({
    name: 'receipts-retry', intervalMs: RECEIPT_RETRY_MS, bootDelayMs: 240 * 1000, run: async () => { await api().retryReceipts(); },
  });
  ctx.jobs.every({
    name: 'holds-release', intervalMs: HOLD_CHECK_MS, bootDelayMs: 270 * 1000, run: async () => { api().releaseLapsedHolds(); },
  });
  ctx.jobs.every({
    name: 'uses-lapse', intervalMs: 60 * 1000, bootDelayMs: 100 * 1000, run: async () => { api().lapseUses(); },
  });
  ctx.jobs.every({
    name: 'visuals-purge', intervalMs: DAY_MS, bootDelayMs: 360 * 1000, run: async () => { api().purgeVisuals(); },
  });
  ctx.jobs.every({
    name: 'checks-purge', intervalMs: DAY_MS, bootDelayMs: 330 * 1000, run: async () => { api().purgeOldChecks(); },
  });

  ctx.data({
    tables: [...TABLES],
    describe: (db) => {
      const vouchers = createVouchersModel(db);
      const count = vouchers.count();
      return count ? [{ label: count > 1 ? `${count} bons cadeaux` : '1 bon cadeau', count }] : [];
    },
    refuse: (db) => (createVouchersModel(db).withBalance() > 0 ? ERASE_REFUSAL : null),
    purge: (db) => {
      if (createVouchersModel(db).withBalance() > 0) throw new Error(ERASE_REFUSAL);
    },
  });
}

module.exports = {
  id, register, buildGiftVouchersApi, memorySettings, assertPepperKept, tableHasRows, PEPPER_NAME,
};
