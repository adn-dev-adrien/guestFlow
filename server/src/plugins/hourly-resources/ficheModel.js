/**
 * The « Fiche passage » of an outside booking (rule 53 of the campaigns spec), read whole for the administrator: who the client is, the session, what
 * each line of the sale is and what paid it, the payments and the money owed back, the terms the client accepted, how the visit went, and the journal of every
 * event newest first. It names no instrument of payment: a line paid in advance reads the words that instrument gave its tender.
 *
 *   ficheOf(row) → { booking, client, sessions, lines, totals, payments, refunds, terms, arrival, history }
 *
 * Everything is read, nothing is computed here but the order of the journal: money comes from the sale document (SETTLEMENT), the journal from `standalone_sale_history`.
 *
 *   resourceFor(resourceId) → the fiche's `resource` block for a booking to create (equipment label / included people)
 *   proposedOptionsOf(resourceId) → the resource's « Options proposées » with their price rule, none on (the fiche of a booking to create)
 *   pageOf(row, { booking }) → ficheOf(row) plus everything the fiche page renders (specs/resources/outside-booking-fiche-page.md rules 1-3, 24-29): the booking as every route answers it
 *       (`cardState`, `actions`, `arrivalSasDone`), `resource` (opening hours, step, minimum duration, capacity), `occupiedSlots` of its day, the resource's `options` (« Options proposées »,
 *       in order, with their price rule and what is on the visit), `summary` (the figures of the Résumé tarifaire, `buckets` by moment), `ledger` (`rows`: one per bucket of the reservation ledger's row contract; `payments`: the money movements) and
 *       `paymentLink`. Still nothing computed here: the figures are the sale document's.
 */

const sdk = require('../sdk');
const { createEquipment, DEFAULT_MAX_PEOPLE } = require('./equipment');
const { prepaidBadgesOf } = require('./prepaidBadges');
const { sessionRefOf } = require('./visitModel');
const { buildVisitLedger } = require('./visitLedger');
const { summaryFigures } = require('./summaryFigures');
const visitBuckets = require('./visitBuckets');

const CHANNEL_LABELS = Object.freeze({
  site: 'Site', 'guest-app': 'Appli du séjour', 'payment-link': 'Lien de paiement', 'mon-bain': 'Mon bain',
});

function createFicheModel({
  db, visits, marks, bookings = null,
}) {
  const core = () => sdk.coreModule('standaloneSale');
  const { lineLabel } = sdk.coreModule('paymentTenders');
  const termsModel = () => sdk.coreModule('termsModel');

  const resourceNameOf = (row) => (db.prepare('SELECT name FROM read_resources WHERE id = ?').get(row.resourceId) || {}).name || 'Ressource';

  // specs/resources/outside-booking-client-record.md rule 6 — where the session came from, as the card's badge says it: the site, « Mon bain », the guest app; nothing for a session typed on the fiche.
  const ORIGIN_LABELS = Object.freeze({ site: 'Site internet', 'mon-bain': 'Mon bain', 'guest-app': 'Appli du séjour' });
  function originLabelOf(row) {
    const booked = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'resource_session_orders'").get()
      && db.prepare("SELECT 1 FROM resource_session_orders WHERE bookingId = ? AND state = 'booked'").get(row.id);
    if (booked) return ORIGIN_LABELS.site;
    const accepted = termsModel().findAcceptanceBySubject({ activity: 'resource', subjectType: 'outsideBooking', subjectRef: String(row.id) });
    return (accepted && ORIGIN_LABELS[accepted.channel]) || null;
  }

  function clientOf(row, document) {
    const stored = row.clientId ? db.prepare('SELECT id, firstName, lastName, email, phone, emailLanguage FROM read_clients WHERE id = ?').get(row.clientId) : null;
    const linked = document && document.document.client && document.document.client.id && document.document.client.kind !== 'passage' ? document.document.client : null;
    const clientRow = stored || (linked ? db.prepare('SELECT id, firstName, lastName, email, phone, emailLanguage FROM read_clients WHERE id = ?').get(linked.id) : null);
    const name = clientRow ? `${clientRow.firstName || ''} ${clientRow.lastName || ''}`.trim() : '';
    return {
      name: name || (document && document.document.customerName) || 'Client',
      email: (clientRow && clientRow.email) || (document && document.document.customerEmail) || null,
      phone: (clientRow && clientRow.phone) || null,
      clientId: clientRow ? clientRow.id : null,
      language: clientRow && clientRow.emailLanguage === 'en' ? 'en' : 'fr',
      originLabel: originLabelOf(row),
    };
  }

  function termsOf(row) {
    const accepted = termsModel().findAcceptanceBySubject({ activity: 'resource', subjectType: 'outsideBooking', subjectRef: String(row.id) });
    if (!accepted) return [];
    const activity = sdk.coreModule('termsActivities').find(accepted.activity);
    return [{
      activity: accepted.activity,
      activityLabel: activity ? activity.label : accepted.activity,
      version: accepted.version,
      acceptedAt: accepted.acceptedAt,
      channel: accepted.channel,
      channelLabel: CHANNEL_LABELS[accepted.channel] || accepted.channel,
    }];
  }

  function linesOf(document, paidBy, marked, deferred) {
    return document.lines.map((line) => ({
      id: line.id,
      bucket: visitBuckets.keyOf({ source: line.source }, deferred),
      ref: line.ref,
      articleRef: line.articleKey || null,
      offered: Boolean(line.offered),
      catalogueCents: line.catalogueCents,
      label: line.label,
      detail: line.detail,
      quantity: line.quantity,
      totalCents: line.totalCents,
      status: line.status,
      statusLabel: line.statusLabel,
      settledCents: line.settledCents,
      session: Boolean(line.fulfilmentRef),
      notTaken: marked.has(line.ref),
      paidBy: paidBy.filter((paid) => paid.lineRef === line.ref).map((paid) => ({ kind: paid.kind, label: paid.label, amountCents: paid.amountCents })),
    }));
  }

  // specs/site/promo-codes.md rule 17 — the promo code a session of the site was ordered with: « Code promo NOEL25 : −12,00 € », worded by the server.
  function promoOf(row) {
    const hasTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'resource_session_orders'").get();
    const order = hasTable ? db.prepare('SELECT promoCode, discountCents FROM resource_session_orders WHERE bookingId = ? AND promoCode IS NOT NULL').get(row.id) : null;
    if (!order || !(Number(order.discountCents) > 0)) return null;
    const { frenchEuros } = sdk.coreModule('money');
    return { code: order.promoCode, discountCents: Number(order.discountCents), label: `Code promo ${order.promoCode} : −${frenchEuros(Number(order.discountCents) / 100)}` };
  }

  function arrivalOf(row) {
    if (row.noShowAt) return { state: 'noShow', at: row.noShowAt };
    if (row.arrivedAt) return { state: 'arrived', at: row.arrivedAt, departedAt: row.departedAt || null };
    return { state: 'expected', at: null };
  }

  function ficheOf(row) {
    const saleId = visits().saleIdOf(row);
    const document = saleId ? visits().documentOf(row) : null;
    const paidBy = saleId ? core().paidByOf(saleId) : [];
    const marked = new Set(marks().marksOf(row.id).map((m) => m.lineRef));
    return {
      booking: {
        id: row.id, resourceId: row.resourceId, resourceName: resourceNameOf(row), date: row.date, startTime: row.startTime, endTime: row.endTime, people: row.people || null, notes: row.notes || '', saleRef: row.saleRef || null,
      },
      client: clientOf(row, document),
      sessions: [{ date: row.date, start: row.startTime, end: row.endTime, resourceName: resourceNameOf(row) }],
      lines: document ? linesOf(document, paidBy, marked, Number(row.arrivalDeferred) === 1) : [],
      totals: document ? document.totals : null,
      promo: promoOf(row),
      payments: saleId ? core().paymentsOf(saleId).map((payment) => ({
        id: payment.id, paidAt: payment.paidAt, receivedCents: payment.receivedCents, tenders: payment.tenders.map((tender) => ({ label: lineLabel(tender), amountCents: tender.amountCents })),
      })) : [],
      prepaid: prepaidBadgesOf(paidBy, sdk.coreModule('money').frenchEuros),
      refunds: document ? document.refundObligations : [],
      terms: termsOf(row),
      arrival: arrivalOf(row),
      history: saleId ? [...core().historyOf(saleId)].reverse() : [{ at: row.createdAt, text: 'Réservation créée', actor: null }],
    };
  }

  // Rule 26 — the resource's « Options proposées », in the list's order, each with its price rule and what the visit holds of it; then, `proposed: false`, the options the visit holds that the
  // list no longer carries (bought on the site before the list changed): the fiche shows what the booking carries, whatever the list says today.
  function optionsOf(row, lines) {
    const suggested = sdk.coreModule('suggestedArticles');
    const proposed = suggested.resolve({ context: { kind: 'resource', id: String(row.resourceId) }, customerContext: 'external' });
    const unitLabels = new Map(suggested.catalogue({ customerContext: 'external' }).map((entry) => [entry.articleRef, entry.unitLabel || null]));
    const heldLine = (articleRef) => lines.find((l) => l.articleKey === articleRef && !l.fulfilmentRef && l.id != null && l.status !== 'cancelled' && !l.legacy) || null;
    const figures = (line) => ({
      selected: Boolean(line),
      quantity: line ? Number(line.quantity) : 0,
      offered: line ? Boolean(line.offered) : false,
      lineId: line ? line.id : null,
      totalCents: line ? line.totalCents : 0,
      status: line ? line.status : null,
      statusLabel: line ? line.statusLabel : null,
      settledCents: line ? line.settledCents : 0,
    });
    const listed = proposed.map((option) => ({
      articleRef: option.articleRef,
      label: option.label,
      priceRule: { unitCents: option.unitCents, unitLabel: unitLabels.get(option.articleRef) || null },
      max: option.max,
      proposed: true,
      ...figures(heldLine(option.articleRef)),
    }));
    const listedRefs = new Set(proposed.map((option) => option.articleRef));
    const seen = new Set();
    const carried = lines
      .filter((l) => l.articleKey && !listedRefs.has(l.articleKey) && !l.fulfilmentRef && l.id != null && l.status !== 'cancelled' && !l.legacy && !seen.has(l.articleKey) && seen.add(l.articleKey))
      .map((line) => ({
        articleRef: line.articleKey,
        label: line.label,
        priceRule: { unitCents: line.unitCents, unitLabel: null },
        max: null,
        proposed: false,
        ...figures(line),
      }));
    return [...listed, ...carried];
  }

  /**
   * Rules 4-6 of fiche-payment-coverage — what paid each line: the sale's payments (`paidByOf`, per line) and, for the session paid on the booking before its document existed
   * (`legacy` line, rule 34), the booking's own payment as one entry `booking`.
   */
  function coverageOf(view, saleId, booking) {
    const allocations = saleId ? core().paidByOf(saleId).map((paid) => ({ ...paid, paymentKey: `standalone-payment:${paid.paymentId}` })) : [];
    const payment = booking && booking.paid ? booking.payment : null;
    const extra = payment ? view.lines.filter((line) => line.legacy).map((line) => ({
      lineRef: line.ref, amountCents: line.totalCents, paymentKey: 'booking', label: payment.label, paidAt: payment.paidAt,
    })) : [];
    return sdk.coreModule('paymentCoverage').coverageOf({ lines: view.lines, allocations, extra });
  }

  // Rule 29 — the figures of the Résumé tarifaire, read off the sale document the visit shows (the stored one, or the quote of the session still to sell).
  const summaryOf = (row, view, coverage) => summaryFigures({
    lines: view.lines,
    totals: view.totals,
    vatByRate: view.vatByRate,
    sessionRef: sessionRefOf(row.id),
    facts: {
      resourceName: resourceNameOf(row), date: row.date, startTime: row.startTime, endTime: row.endTime, offeredMinutes: Number(row.offeredMinutes) || 0,
      adjustCents: row.sessionAdjustCents, reductionPercent: row.sessionReductionPercent,
    },
    buckets: view.buckets,
    coverage,
  });

  function resourceOf(row) {
    const resource = db.prepare('SELECT * FROM read_resources WHERE id = ?').get(row.resourceId);
    if (!resource) return null;
    const found = createEquipment({ db }).of(resource);
    return {
      id: resource.id,
      name: resource.name,
      openTime: resource.openTime,
      closeTime: resource.closeTime,
      slotMinutes: Number(resource.slotDuration) || 60,
      minimumUsageMinutes: Number(resource.minimumUsageMinutes) || 0,
      turnoverMinutes: Number(resource.turnoverMinutes) || 0,
      capacity: Number(resource.sessionMaxPeople) > 0 ? Number(resource.sessionMaxPeople) : DEFAULT_MAX_PEOPLE,
      equipment: found ? { label: found.label, included: found.included } : null,
    };
  }

  function pageOf(row, { booking = null } = {}) {
    const base = ficheOf(row);
    const viewed = visits().view(row, { reception: false });
    const view = viewed.status === 200 ? viewed.body : null;
    const saleId = visits().saleIdOf(row);
    const payments = saleId ? sdk.coreModule('pendingChequesModel').withSaleBankDays(db, saleId, core().paymentsOf(saleId)) : [];
    const badges = sdk.coreModule('salePaymentReconciliation').badgesOf(payments);
    const reconciliationOf = (payment) => badges.get(payment.id) || null;
    const current = bookings ? bookings().findById(row.id) : null;
    return {
      ...base,
      booking: { ...base.booking, ...(booking || current || {}) },
      resource: resourceOf(row),
      occupiedSlots: bookings ? bookings().getOccupiedSlots(row.resourceId, row.date) : [],
      options: view ? optionsOf(row, view.lines) : [],
      summary: view ? summaryOf(row, view, coverageOf(view, saleId, booking || current)) : null,
      ledger: view ? buildVisitLedger({
        booking: row, document: { totals: view.totals, document: view.document }, payments, allocations: saleId ? core().paidByOf(saleId) : [], buckets: view.buckets, canAct: !row.noShowAt, reconciliationOf, paymentLink: view.paymentLink,
      }) : null,
      paymentLink: view ? view.paymentLink : null,
      deferComplementToEnd: Number(row.arrivalDeferred) === 1,
      version: view ? view.document.version : 0,
    };
  }

  /** Rule 26 — the « Options proposées » of a resource for a booking still to create: the same rows, none switched on. */
  const proposedOptionsOf = (resourceId) => optionsOf({ resourceId }, []);

  /** The resource block of a fiche for a booking still to create: the same `{ …, equipment: { label, included } }` the stored fiche carries. */
  const resourceFor = (resourceId) => resourceOf({ resourceId });

  return { ficheOf, pageOf, proposedOptionsOf, resourceFor };
}

module.exports = { createFicheModel };
