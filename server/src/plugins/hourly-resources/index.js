/**
 * Ressources à l'heure — module per specs/plugins/plugins-phase-3c-hourly-resources.md §3.C.
 *
 * A resource sold by the hour (the nordic bath) is priced through the core's price-line contributor
 * (rule 11), its hours are placed on real slots at the arrival SAS (rule 12) and show on the planning
 * (rule 14); it can also be rented outside a stay (the external bookings). Its presence is what
 * offers a `per_hour` resource at all (rule 18); the lines already sold are core data and stay.
 */

const sdk = require('../sdk');
const {
  MIGRATIONS, resetHourlyColumns, countHourlySettings, hasTable, hasColumn,
} = require('./migrations');
const bookingsModel = require('./bookingsModel');
const { createNewBookings } = require('./newBookings');
const schedulingModel = require('./schedulingModel');
const planningCardsModel = require('./planningCardsModel');
const { createController } = require('./controller');
const { createBathSubject } = require('./studioSubject');
const { create: createCalendarItemsModel } = require('./calendarItemsModel');
const { createVisitModel } = require('./visitModel');
const { createVisitController } = require('./visitController');
const { buildRouter } = require('./routes');
const { createHourlyContributor } = require('./pricing');
const { createHourlyFamily } = require('./hourlyFamily');
const { createSasStep } = require('./sasStep');
const { buildCatalogueLines } = require('./catalogueLines');
const { createScheduler } = require('./scheduler');
const { createSlotAvailability } = require('./slotAvailability');
const { createBathFulfilment } = require('./bathFulfilment');
const { createOutsideOffer } = require('./outsideOffer');
const { createSessionAccess } = require('./sessionAccess');
const { createAbsenceImpact } = require('./absenceImpactModel');
const { createHoldsModel } = require('./holdsModel');
const { createSessionOrdersModel } = require('./sessionOrdersModel');
const { createPublicSessionService } = require('./publicSessionService');
const { isOfferedOnline } = require('./sessionQuote');
const { validateHourlyRates } = require('./resourceRates');
const { describeRequest } = require('./weekendWindow');
const { createMomentClock } = require('./momentClock');
const { createEquipment } = require('./equipment');
const { buildPublicSessionController } = require('./publicSessionController');
const { buildPublicSessionRouter } = require('./publicSessionRoutes');
const { CHANNEL: ONLINE_SALES_CHANNEL, CHANNEL_LABEL: ONLINE_SALES_LABEL } = require('./sessionNotices');
const { createLineMarksModel } = require('./lineMarksModel');
const { createFicheModel } = require('./ficheModel');
const { createDayEvents } = require('./dayEvents');
const { createOptionPurchases } = require('./optionPurchases');
const { createEquipmentHandouts } = require('./equipmentHandouts');
const { createFinanceActivity } = require('./financeActivity');
const { createClientLinks } = require('./clientLinks');
const occupancyModel = require('./occupancyModel');
const { createInvoicing } = require('./invoicing');
const { createInvoiceMail, KIND: INVOICE_MAIL_KIND } = require('./invoiceMail');
const { SETTINGS, outsideVatRateOf, ignitionReminderTimeOf } = require('./settings');
const { createSessionList } = require('./sessionList');
const { createPushLogModel } = require('./pushLogModel');
const { createSessionPushJob, IGNITION_PREF, START_PREF } = require('./sessionPushRunner');
const { createTermsSeed } = require('./termsSeed');

const id = 'hourly-resources';
const SESSION_SOURCE = 'outsideSession';

const plural = (n, one, many) => (n > 1 ? `${n} ${many}` : `1 ${one}`);
const eurosText = (amount) => `${Number(amount).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

function register(ctx) {
  ctx.settings.declare(SETTINGS);
  ctx.migrations(MIGRATIONS);

  // Built on first use: `resource_bookings` exists only once the plugin is installed, and an erasure
  // drops it.
  const lazy = (build) => {
    let built = null;
    const get = () => {
      if (!built) built = build();
      return built;
    };
    get.reset = () => { built = null; };
    return get;
  };
  const equipmentRules = lazy(() => createEquipment({ db: ctx.db }));
  const lineMarks = lazy(() => createLineMarksModel(ctx.db));
  // specs/sas/outside-booking-sas.md — the visit of an outside client: its money is the core's sale document, read and written through the visit model.
  let visits = null;
  // Loop t1 B-3 (pricing-components rules 61, 88, outside-booking-sas rule 28) — one rate per (class, context): the rate typed on the catalogue for the
  // `resources` class is the only rate, as the core's settings provider reads it, so a session paid in the booking dialog and one sold at
  // the visit's mini SAS are booked and invoiced at the same rate.
  const outsideVatRate = () => outsideVatRateOf(ctx.db);
  const bookings = lazy(() => bookingsModel.create(ctx.db, { standaloneVatRate: outsideVatRate, visits: () => visits() }));
  visits = lazy(() => createVisitModel({
    db: ctx.db, bookings, marks: lineMarks, equipment: equipmentRules,
  }));
  const scheduling = lazy(() => schedulingModel.create(ctx.db));
  const planningCards = lazy(() => planningCardsModel.buildModel(ctx.db));
  const reservations = sdk.coreModule('reservationsModel');
  const invoicing = lazy(() => createInvoicing({ bookings, visits }));
  const calendarItems = lazy(() => createCalendarItemsModel(ctx.db));
  // specs/accounting/online-sale-invoices.md rules 26-28 — the invoice of a booking by e-mail, sent by GuestFlow with Qonto's PDF.
  const invoiceMail = lazy(() => createInvoiceMail({
    db: ctx.db, bookings, visits, invoicing, sendTemplate: (mail) => ctx.mail.sendTemplate(mail),
  }));
  const controller = lazy(() => createController({
    bookings, calendarItems, scheduling, planningCards, reservations, invoicing, invoiceMail, equipment: equipmentRules,
    cancellation: (bookingId) => publicSessions().cancellationOf(bookingId),
  }));
  const fiche = lazy(() => createFicheModel({ db: ctx.db, visits, marks: lineMarks, bookings }));
  const visitController = lazy(() => createVisitController({ bookings, visits, invoicing, fiche, bookingPayload: (booking, req) => controller().bookingPayload(booking, req) }));

  // specs/planning/dashboard-upcoming-events.md rules 3, 6 — the bath on the home's « Événements à venir »: two events per outside booking, one per stay session.
  const dayEvents = lazy(() => createDayEvents({ bookings, planningCards }));
  ctx.dayEvents((args) => (hasTable(ctx.db, 'resource_bookings') ? dayEvents().list(args) : []));
  const optionPurchases = createOptionPurchases(ctx.db);
  ctx.optionPurchases((args) => (hasTable(ctx.db, 'resource_bookings') ? optionPurchases(args) : []));

  // Rules 20-21 — the sales made outside any stay, for the journal and the card batch.
  ctx.standaloneSales((window) => (hasTable(ctx.db, 'resource_bookings') ? bookings().standaloneSales(window) : []));
  // specs/accounting/finance-internal-cash-and-plugin-activity.md rules 14-22 — the bath as a card of the Suivi financier, beside the logements.
  const financeActivity = lazy(() => createFinanceActivity({ db: ctx.db, occupancy: occupancyModel.create(ctx.db), vatRateFor: (row) => bookings().vatFor(row).rate }));
  ctx.financeActivity((window) => financeActivity()(window));
  // specs/clients/client-purchases-and-merge.md rules 2-3, 12, 17 — the sessions on the client sheet's « Achats », and their move when two records are merged.
  const clientLinks = lazy(() => createClientLinks(ctx.db));
  ctx.clientPurchases((args) => clientLinks().purchases(args));
  ctx.clientMerge((args) => clientLinks().merge(args));
  // Dashboard « Nouvelles réservations » (specs/planning/dashboard-ical-new-reservations.md rule 11) — the sessions booked outside any stay.
  ctx.newBookings((window) => createNewBookings(ctx.db, { badgesOf: (id) => bookings().findById(id).prepaid }).list(window));
  // specs/linen/bathrobe-stay-option.md rule 18 (SDK 2.56.0) — the bathrobes (any per-person equipment) the live sessions hand out, for the laundry.
  ctx.equipmentHandouts((window) => createEquipmentHandouts(ctx.db).list(window));
  // The outside-visit spec rule 37 — the resources sold by the hour are the contexts of the generic « Options proposées » lists (kind `resource`); the lists
  // themselves are the core's `suggested_articles` rows, never a setting of this plugin. Site-outside-resource-booking rule 35 — a list is shown on the site while the resource is offered there.
  // specs/guest-app/guest-app-studio-subject-interface.md rule 3 — the nordic bath is a place of the Studio, declared here: guest-app draws it, this plugin only says what it is.
  ctx.studioSubject(createBathSubject({ db: () => ctx.db }));
  ctx.suggestionContexts({
    kind: 'resource',
    label: 'Ressources à l’heure',
    list: () => (hasTable(ctx.db, 'resources')
      ? ctx.db.prepare("SELECT id, name AS label FROM read_resources WHERE priceType = 'per_hour' AND showsPlanningCard = 1 ORDER BY name, id").all()
      : []),
    shownOnSite: (id) => hasTable(ctx.db, 'resources') && isOfferedOnline(ctx.db.prepare('SELECT * FROM read_resources WHERE id = ?').get(Number(id))),
  });
  // specs/gift-vouchers/gift-voucher-campaigns.md rule 37 — the bath's own general terms: a draft, versions and a tab of Réglages → Conditions générales, kept like the lodging's. The first draft is seeded, never published.
  ctx.termsActivity({
    key: 'resource', label: 'Séances et activités', seed: createTermsSeed({ companyName: () => sdk.coreModule('settingsModel').read().companyName }),
  });
  // specs/site/promo-codes.md rules 2, 14, 19 (SDK 2.78.0) — what a promo code may discount here: the bath sessions outside a stay, per hourly resource (read live: a new resource is in the code form by itself).
  ctx.promoTarget({
    kind: 'session',
    label: 'Séances',
    items: () => ctx.db.prepare("SELECT id, name FROM read_resources WHERE priceType = 'per_hour' AND showsPlanningCard = 1 ORDER BY name, id").all().map((row) => ({ id: Number(row.id), label: String(row.name) })),
    // Rule 9 — a session's use is held while its order holds the slot or is booked; a lapsed order, or one whose money is owed back, gives it back.
    stillHeld: (ref) => {
      const order = ctx.db.prepare('SELECT state FROM resource_session_orders WHERE ref = ?').get(String(ref).replace(/^session:/, ''));
      return Boolean(order) && (order.state === 'held' || order.state === 'booked');
    },
  });
  // Rules 18, A2 — the attachments still to join, the invoices cancelled by hand in Qonto.
  ctx.jobs.every({ name: 'resource-invoices-watch', intervalMs: 60 * 60 * 1000, bootDelayMs: 5 * 60 * 1000, run: () => invoicing().watch() });

  // specs/options/option-day-evening-prices.md rule 3 (SDK 2.83.0) — the bath's evening switch and weekend window are the clock of the options priced by moment.
  ctx.momentClock(createMomentClock(() => ctx.db));
  // Rule 11 — the `per_hour` lines of a quote.
  const hourlyContributor = createHourlyContributor();
  ctx.priceLineContributor(hourlyContributor);
  // Rules 5, 47 of the pricing components — the same contributor, wrapped as the `hourly` family of the Articles head.
  ctx.articleFamily('hourly', createHourlyFamily(hourlyContributor));
  // specs/options/options-resources-ux.md rule 19 — the evening / external rates and the schedule on the card.
  ctx.resourceCatalogueLines(buildCatalogueLines);
  // gift-voucher-week-weekend-and-print rules 2, 28 — the price grids of an hourly resource are checked here, not by the core.
  ctx.resourceValidator((body, stored) => [...validateHourlyRates(body, stored), ...equipmentRules().validate(body, stored)]);

  // Rule 10 — the external bookings, the SAS picker's free slots and the planning cards, at their
  // current URLs.
  ctx.mount('/api/resource-bookings', buildRouter(controller, visitController));
  // specs/resources/hourly-weekend-window.md rules 11-12 — the editor asks what a window reads like (the sentence, the refusal) as it is typed; the server writes every word about it.
  ctx.route('post', '/api/resources/weekend-window', (req, res) => {
    const answer = describeRequest(req.body);
    res.status(answer.status).json(answer.body);
  });
  ctx.route('get', '/api/resources/:id/free-slots', (req, res) => controller().freeSlots(req, res));
  // Rule 19 of specs/resources/per-person-equipment.md — what a count of the resource's equipment costs a hosted guest, said by the server (« 2 × 8 € = 16 € »).
  ctx.route('get', '/api/resources/:id/equipment-price', (req, res) => controller().equipmentPrice(req, res));
  ctx.route('get', '/api/planning/resource-cards', (req, res) => controller().resourceCards(req, res));
  ctx.route('post', '/api/planning/resource-cards/done', (req, res) => controller().setResourceCardDone(req, res));
  // The reception prepares the bath: it toggles its cards and reads the external bookings of the day.
  ctx.reception([
    { method: 'POST', re: /^\/planning\/resource-cards\/done$/ },
    { method: 'GET', re: /^\/resource-bookings\/planning-events$/ },
    // specs/planning/calendar-bath-sessions.md rule 10 — the sessions of the all-logements calendar (names, hours, logement).
    { method: 'GET', re: /^\/resource-bookings\/calendar-items$/ },
    // specs/sas/outside-booking-sas.md rule 7 — the reception runs the mini SAS inside the day window; paid lines and refunds stay the administrator's (403 in the controller).
    { method: 'GET', re: /^\/resource-bookings\/\d+\/visit(\/articles)?$/ },
    { method: 'POST', re: /^\/resource-bookings\/\d+\/visit(\/quote|\/payment)?$/ },
    { method: 'PATCH', re: /^\/resource-bookings\/\d+\/visit\/lines\/\d+$/ },
    { method: 'POST', re: /^\/resource-bookings\/\d+\/visit\/lines\/\d+\/not-taken$/ },
    { method: 'POST', re: /^\/resource-bookings\/\d+\/visit\/payment-link(\/\d+\/email)?$/ },
    { method: 'DELETE', re: /^\/resource-bookings\/\d+\/visit\/payment-link\/\d+$/ },
  ]);

  // specs/guest-app/guest-app.md rules 28-31 — the slots a guest books from the app, read from this planning.
  const scheduler = lazy(() => createScheduler(ctx.db));
  ctx.resourceScheduler({
    slotsForStay: (args) => scheduler().slotsForStay(args),
    validateSessions: (args) => scheduler().validateSessions(args),
    orderSupplement: (args) => scheduler().orderSupplement(args),
    // specs/guest-app/guest-bath-session-move.md rules 10-11 — what sessions owe in the evening and what a stay's lines bill of it: without them a moved session is priced at nothing.
    eveningNeed: (args) => scheduler().eveningNeed(args),
    eveningLines: (args) => scheduler().eveningLines(args),
  });
  // Rules 48-49 of the pricing components — the planning's availability, and the booking a sale of an hourly resource takes.
  const slotAvailability = createSlotAvailability(scheduler);
  ctx.slotAvailability(slotAvailability);
  // specs/pricing/hourly-absences.md rule 16 — the sessions already booked that an absence being entered would refuse.
  const absenceImpact = lazy(() => createAbsenceImpact(ctx.db));
  ctx.absenceImpact((range) => absenceImpact().impactOf(range));
  ctx.absenceWording(require('./absenceWording'));
  ctx.articleFulfilment('hourly-slot', createBathFulfilment({ slotAvailability }));

  // specs/gift-vouchers/gift-voucher-campaigns.md rules 25, 29, 53 — what another plugin may ask of the outside bookings of an hourly resource: free slots, a 15-minute hold,
  // a booking with its priced lines and its tenders. No instrument of payment is named here; the holds lapse by themselves, the job below tidies them.
  const holds = lazy(() => createHoldsModel(ctx.db));
  // Rule 23 — a session booked from the website is told to the operator: push on the shared channel and e-mail, best effort.
  const notify = (notice) => {
    Promise.resolve().then(() => sdk.coreModule('notificationService').notifyOperator(notice)).catch(() => {});
  };
  const outsideOffer = lazy(() => createOutsideOffer({
    db: ctx.db, bookings, occupancy: occupancyModel.create(ctx.db), holds: holds(), terms: ctx.terms, notify, invoiceAtPayment: (bookingId) => invoicing().issueAtPayment(bookingId),
  }));
  // specs/guest-app/guest-app-bath-session-access.md — what the guest app of an outside bath session reads and adds to the booking (optional members of the offer).
  const sessionAccess = lazy(() => createSessionAccess({ db: ctx.db, offer: outsideOffer(), bookings, visits }));
  ctx.resourceBookingOffer({
    sessionOf: (id) => sessionAccess().sessionOf(id),
    sessionsAround: (args) => sessionAccess().sessionsAround(args),
    priceLines: (args) => sessionAccess().priceLines(args),
    addLines: (args) => sessionAccess().addLines(args),
    extendQuote: (args) => sessionAccess().extendQuote(args),
    extend: (args) => sessionAccess().extend(args),
    sendAppLink: (args) => publicSessions().sendAppLink(args),
    freeSlots: (args) => outsideOffer().freeSlots(args),
    quote: (args) => outsideOffer().quote(args),
    hold: (args) => outsideOffer().hold(args),
    release: (ref) => outsideOffer().release(ref),
    bookOutside: (args) => outsideOffer().bookOutside(args),
    limits: (args) => outsideOffer().limits(args),
    bookingsIn: (args) => outsideOffer().bookingsIn(args),
    equipmentFor: (args) => outsideOffer().equipmentFor(args),
    weekendWindow: (args) => outsideOffer().weekendWindow(args),
    weekendText: (args) => outsideOffer().weekendText(args),
  });
  ctx.jobs.every({ name: 'resource-holds-expire', intervalMs: 60 * 1000, bootDelayMs: 90 * 1000, run: () => holds().expire() });
  ctx.pushChannel({ key: ONLINE_SALES_CHANNEL, label: ONLINE_SALES_LABEL, shared: true });

  // specs/resources/resource-ignition-and-session-push.md — the push at the moment a resource must be lit and at the start of each session, stay or outside, through
  // the core's one scheduled-push pass (the lodging's arrival / departure and the breakfast use it too).
  ctx.pushChannel({ key: IGNITION_PREF, label: 'Allumage des ressources' });
  ctx.pushChannel({ key: START_PREF, label: 'Début des séances' });
  const sessionPushJob = lazy(() => createSessionPushJob({
    sessionList: createSessionList(ctx.db),
    log: createPushLogModel(ctx.db),
    pushService: sdk.coreModule('pushService'),
    runPass: sdk.coreModule('scheduledPushPass').runScheduledPushPass,
    reminderTime: () => ignitionReminderTimeOf(ctx.settings),
  }));
  ctx.jobs.every({ name: 'resource-session-push', intervalMs: 60 * 1000, run: () => sessionPushJob()() });

  // specs/site/site-outside-resource-booking.md — the website's booking of a session, paid online in full: `/public/v1/sessions/**`, its paid callback and its lapse job.
  const settingsModel = () => sdk.coreModule('settingsModel');
  const sessionOrders = lazy(() => createSessionOrdersModel(ctx.db));
  const publicSessions = lazy(() => createPublicSessionService({
    db: ctx.db,
    // The outside offer does not read a live booking: `sessionOf` is the session access's (the mail's live slot, « Envoyer par e-mail »).
    offer: { ...outsideOffer(), sessionOf: (id) => sessionAccess().sessionOf(id) },
    orders: sessionOrders(),
    terms: ctx.terms,
    payments: {
      saleLink: (sale, options) => sdk.core.payments.saleLink(sale, options),
      refreshLink: (linkId) => sdk.core.payments.refreshBasketLink(linkId),
      withdrawLink: (linkId) => sdk.core.payments.withdrawBasketLink(linkId),
    },
    engine: { quote: (request) => sdk.coreModule('standaloneSale').quote(request) },
    suggest: (resourceId) => sdk.coreModule('suggestedArticles').resolve({ context: { kind: 'resource', id: resourceId }, customerContext: 'external' }),
    notify,
    sendTemplate: (mail) => ctx.mail.sendTemplate(mail),
    invoiceFile: async (bookingId) => ((bookings().rawById(bookingId) || {}).invoiceMailedAt ? null : invoicing().invoiceFile(bookingId)),
    invoiceIssuing: (bookingId) => invoicing().issuingNow(bookingId),
    invoiceMailed: (bookingId) => bookings().setInvoiceMailed(bookingId, new Date().toISOString()),
    address: () => sdk.core.settings.companyAddress(),
    companyName: () => String(settingsModel().read().companyName || '').trim() || 'GuestFlow',
    basketSource: SESSION_SOURCE,
  }));
  // specs/emails/outside-stay-email-log.md rules 9-10 — « Renvoyer » of the e-mail history: this plugin sends its own confirmation again.
  ctx.mail.onResend('session-booking', (args) => publicSessions().resendConfirmation(args));
  ctx.mail.onResend('guest-app-link', (args) => publicSessions().resendAppLink(args));
  ctx.mail.onResend('session-cancellation', (args) => publicSessions().resendCancellation(args));
  ctx.mail.onResend(INVOICE_MAIL_KIND, (args) => invoiceMail().resend(args));
  // specs/accounting/online-sale-invoices.md rule 14 — the invoice of the session a payment link paid, so the provider joins its PDF to the credits.
  ctx.saleInvoices(({ paymentLinkId }) => {
    if (!hasTable(ctx.db, 'resource_bookings') || !hasTable(ctx.db, 'standalone_sale_payments')) return null;
    const found = ctx.db.prepare(`SELECT b.qontoInvoiceId AS invoiceId FROM standalone_sale_payments p
      JOIN resource_bookings b ON b.saleRef = 'standalone:' || p.saleId
      WHERE p.source = ? AND b.qontoInvoiceId IS NOT NULL AND b.invoiceCancelledAt IS NULL LIMIT 1`).get(`payment-link:${paymentLinkId}`);
    return found || null;
  });
  const proofGuard = sdk.proofGuard.createProofGuard({ secret: () => sdk.secrets.getOrCreate(sdk.proofOfWork.SECRET_NAME, 32) });
  const sessionRouter = lazy(() => {
    const limiters = sdk.coreModule('rateLimiters');
    return buildPublicSessionRouter({
      guard: sdk.middleware.publicApi,
      sessions: buildPublicSessionController({
        service: publicSessions(),
        proof: (req) => proofGuard.check({ body: req.body, ip: req.visitor && req.visitor.ip }),
        respond: sdk.coreModule('publicHttp'),
        siteOrigin: () => settingsModel().publicSiteOrigin(),
      }),
      limiters: { confirm: limiters.bookingRequestLimiter, status: limiters.paymentStatusLimiter },
    });
  });
  ctx.mount('/public/v1/sessions', (req, res, next) => sessionRouter()(req, res, next), { public: true });
  ctx.paymentBasket({
    source: SESSION_SOURCE,
    paid: (event) => publicSessions().paid(event),
    labels: { refundOne: 'Séance en ligne à rembourser', refundMany: 'Séances en ligne à rembourser' },
  });
  ctx.jobs.every({ name: 'session-orders-lapse', intervalMs: 60 * 1000, bootDelayMs: 95 * 1000, run: async () => { publicSessions().lapseDue(); } });

  // Rule 12 — the « Planifier » step of the arrival SAS.
  const sasStep = createSasStep({ db: ctx.db, scheduling, reservations });
  ctx.sasData((reservationId) => sasStep.data(reservationId));
  ctx.sasCommit(sasStep.hook);

  // Rule 17 (P16) — warn, then erase: the external bookings hold money, journaled or not.
  ctx.data({
    tables: ['resource_bookings', 'resource_booking_holds', 'resource_visit_line_marks', 'resource_session_orders', 'hourly_resource_push_log'],
    describe: (db) => {
      const lines = [];
      if (hasTable(db, 'resource_bookings')) {
        const all = db.prepare('SELECT COUNT(*) AS n FROM resource_bookings').get().n;
        // The bookings paid for an amount. A payment recorded since 1.4.0 with a part on the books is a sale of the
        // accounting export: the erase takes it out of every month re-exported (specs/resources/resource-booking-pricing-and-invoicing.md
        // rule 21). A « Payé » ticked before (A4), or all in caisse interne, is in no ledger.
        const recorded = hasColumn(db, 'resource_bookings', 'paymentRecordedAt');
        const paidRows = db.prepare(`SELECT totalPrice, reservationId${recorded ? ', paymentRecordedAt, paymentTenders' : ''} FROM resource_bookings WHERE paid = 1 AND totalPrice > 0`).all();
        const onTheBooks = (row) => {
          if (!row.paymentRecordedAt || row.reservationId) return false;
          try { return JSON.parse(row.paymentTenders || '[]').some((t) => !t.internal); } catch { return false; }
        };
        const sum = (rows) => rows.reduce((total, row) => total + Number(row.totalPrice || 0), 0);
        const sold = paidRows.filter(onTheBooks);
        const unledgered = paidRows.filter((row) => !onTheBooks(row));
        if (sold.length > 0) {
          lines.push({
            label: `${plural(sold.length, 'réservation hors séjour', 'réservations hors séjour')}, ${eurosText(sum(sold))} encaissés, retirés de l’export comptable`,
            count: sold.length,
            warning: true,
          });
        }
        if (unledgered.length > 0) {
          lines.push({
            label: `${plural(unledgered.length, 'réservation hors séjour', 'réservations hors séjour')}, ${eurosText(sum(unledgered))} encaissés, absents de la compta`,
            count: unledgered.length,
            warning: true,
          });
        }
        const invoiced = hasColumn(db, 'resource_bookings', 'invoiceCancelledAt')
          ? db.prepare('SELECT COUNT(*) AS n FROM resource_bookings WHERE qontoInvoiceId IS NOT NULL AND invoiceCancelledAt IS NULL').get().n
          : 0;
        if (invoiced > 0) {
          lines.push({ label: `${plural(invoiced, 'facture Qonto émise', 'factures Qonto émises')} : elles restent dans Qonto`, count: invoiced, warning: true });
        }
        // Loop t1 D-4 — since 4.2.0 a visit's money lives on its sale document: received, and owed back, it stays with the core's sale (the counter lists it).
        if (hasTable(db, 'standalone_sales') && hasColumn(db, 'resource_bookings', 'saleRef')) {
          const money = db.prepare(`SELECT COUNT(DISTINCT s.id) AS n, COALESCE(SUM(p.receivedCents), 0) AS cents FROM standalone_sales s
            JOIN resource_bookings b ON b.saleRef = 'standalone:' || s.id JOIN standalone_sale_payments p ON p.saleId = s.id`).get();
          const owed = db.prepare(`SELECT COALESCE(SUM(o.amountCents), 0) AS cents FROM standalone_sale_obligations o
            JOIN resource_bookings b ON b.saleRef = 'standalone:' || o.saleId WHERE o.status = 'open'`).get().cents;
          if (money.cents > 0) {
            lines.push({
              label: `${plural(money.n, 'visite', 'visites')} hors séjour, ${eurosText(money.cents / 100)} encaissés sur leur vente${owed > 0 ? `, dont ${eurosText(owed / 100)} à rembourser` : ''} : la vente reste dans « Ventes hors séjour »`,
              count: money.n,
              warning: true,
            });
          }
        }
        const unpaid = all - paidRows.length;
        if (unpaid > 0) lines.push({ label: plural(unpaid, 'réservation hors séjour', 'réservations hors séjour'), count: unpaid });
      }
      const configured = countHourlySettings(db);
      if (configured > 0) {
        lines.push({ label: 'les réglages horaires des ressources (créneaux, chauffe, maintien en température, soirée, tarifs extérieurs)', count: configured });
      }
      return lines;
    },
    purge: (db) => {
      resetHourlyColumns(db);
      bookings.reset();
      visits.reset();
      visitController.reset();
      invoicing.reset();
      holds.reset();
      sessionOrders.reset();
      publicSessions.reset();
      sessionRouter.reset();
      outsideOffer.reset();
      scheduling.reset();
      planningCards.reset();
      sessionPushJob.reset();
      scheduler.reset();
      controller.reset();
      dayEvents.reset();
    },
  });
}

module.exports = { id, register };
