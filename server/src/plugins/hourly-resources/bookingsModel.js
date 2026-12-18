/**
 * Resource bookings model — sole DB access for `resource_bookings` (standalone resource slots, e.g. a
 * spa). Owns the booking price (server-authoritative, `priceBooking`, shared by the preview and the commit), the turnover-aware slot-conflict
 * check, and CRUD. `create`/`update` return `{ ok, id }` or `{ error, status }` for the thin controller.
 *
 * Exports a default model bound to the production database, and a `create(db)` factory for tests.
 */

const crypto = require('node:crypto');
const sdk = require('../sdk');
const resourceOccupancyModel = require('./occupancyModel');
const { formatTimeShort } = sdk.coreModule('dateFr');
const { isValidEmailAddress } = sdk.coreModule('emailAddress');
const { priceBookingLines, offeredRefusal, vatOf } = require('./bookingPricing');
const { windowOf, normalizeWindow } = require('./weekendWindow');
const { createEquipment } = require('./equipment');
const visitBuckets = require('./visitBuckets');
const { bookingCardState } = require('./planningCardsModel');

// Sale-invoice-billing-address rule 13 — an invoice nothing sent to the customer yet.
const UNSENT_INVOICE_NOTICE = 'Facture non envoyée au client';

// A slot a plugin holds before it reaches the planning, when its source names it in no words of its own.
const HELD_SLOT = 'Créneau réservé, en attente';

const JOIN_QUERY = `
  SELECT rb.*,
    r.name AS resourceName, r.slotDuration, r.openTime, r.closeTime, r.turnoverMinutes, r.openDays,
    c.firstName, c.lastName,
    p.name AS propertyName
  FROM resource_bookings rb
  LEFT JOIN read_resources r ON rb.resourceId = r.id
  LEFT JOIN read_clients c ON rb.clientId = c.id
  LEFT JOIN read_properties p ON rb.propertyId = p.id
`;

function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return d.toISOString().split('T')[0];
}

function toMinutes(timeStr) {
  if (!timeStr) return 0;
  const [hours, minutes] = timeStr.split(':').map(Number);
  return (hours * 60) + (minutes || 0);
}

// The request's shape, judged where the model takes it (specs/resources/resource-supplements-total-server-side.md rule 23). A plugin
// reads no core helper for this: the checks are the ones of `utils/bodyText` (hosting-h2 rule 68).
const CLOCK_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const isClockTime = (value) => typeof value === 'string' && CLOCK_TIME.test(value);
const isText = (value) => value === undefined || value === null || typeof value === 'string';
const isFlag = (value) => value === true || value === false || value === 1 || value === 0;
const notSent = (value) => value === undefined || value === null || value === '';
function positiveId(value) {
  const n = typeof value === 'string' && /^[1-9]\d*$/.test(value) ? Number(value) : value;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}
const refused = (message) => ({ error: message, status: 400 });
// The people declared for a session (specs/site/site-outside-resource-booking.md rule 26): a whole number from 1 to 100, informational.
const peopleOf = (value) => {
  const n = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value;
  return Number.isInteger(n) && n >= 1 && n <= 100 ? n : null;
};
const STAY_LINK_MESSAGE = 'Séance hors séjour : aucune réservation à lier.';
const HAS_STAY_MESSAGE = 'Cette séance appartient à un séjour : son paiement est celui du séjour.';

function shapeRefusal(payload, stored = null) {
  const kept = (field) => stored && payload[field] === stored[field];
  for (const field of ['startTime', 'endTime']) {
    if (payload[field] !== undefined && !kept(field) && !isClockTime(payload[field])) return refused('Heure invalide.');
  }
  if (payload.date !== undefined && typeof payload.date !== 'string') return refused('Date invalide.');
  for (const field of ['notes']) {
    if (!isText(payload[field])) return refused('Texte attendu.');
  }
  if (payload.paid !== undefined && !isFlag(payload.paid)) return refused('Valeur invalide.');
  const total = payload.displayedTotal;
  if (!notSent(total) && (typeof total === 'object' || typeof total === 'boolean' || !Number.isFinite(Number(total)))) return refused('Valeur invalide.');
  return null;
}

const { roundMoney } = sdk.coreModule('money');

function parseTenders(raw) {
  try {
    const parsed = JSON.parse(raw || 'null');
    return Array.isArray(parsed) ? parsed : null;
  } catch { return null; }
}

// Rule 37 — `paid` is the truth of a payment: every write of this release sets it with the payment columns, and a
// release before 1.4.0 (after a rollback) only knows this flag — its untick leaves `paidAt` behind, never `paid`.
const isPaid = (row) => Number(row && row.paid) === 1;

// What the screens read of a booking's money (rules 11, 15, 19, 28). The flags are the server's answer: the client
// never derives « frozen », « may invoice » or « may arrive » from the columns.
function enrichBooking(b) {
  // Rule 2 of specs/resources/outside-booking-client-record.md — the legacy visitor columns stay in the table but never leave it: the client is the booking's one identity.
  delete b.clientName;
  delete b.clientPhone;
  b.displayName = (b.firstName || b.lastName)
    ? [b.firstName, b.lastName].filter(Boolean).join(' ')
    : 'Client externe';
  const tenders = parseTenders(b.paymentTenders);
  b.paid = isPaid(b);
  b.payment = b.paid ? paymentView(tenders, b.paidAt) : null;
  b.frozen = Boolean(b.qontoInvoiceId) && !b.invoiceCancelledAt;
  b.invoice = b.qontoInvoiceId
    ? {
      number: b.invoiceNumber || null,
      issuedAt: b.invoiceIssuedAt || null,
      cancelled: Boolean(b.invoiceCancelledAt),
      markedPaid: Number(b.invoiceMarkedPaid) === 1,
      notice: b.invoiceMailedAt || b.invoiceCancelledAt ? null : UNSENT_INVOICE_NOTICE,
      attachment: { state: b.attachmentState || null, attempts: Number(b.attachmentAttempts || 0), error: b.attachmentLastError || null },
    }
    : null;
  b.invoiceAuto = b.invoiceAutoState && !b.qontoInvoiceId ? { state: b.invoiceAutoState, error: b.invoiceAutoError || null } : null;
  b.external = !b.reservationId;
  b.arrived = Boolean(b.arrivedAt);
  return b;
}

const methodLabel = (method) => sdk.coreModule('paymentTenders').methodLabel(method);

// What the screens and the invoice read of the money taken: its day, its tender lines, the caisse interne part, on the books or not, a card in it.
function paymentView(tenders, paidAt) {
  return {
    paidAt: paidAt || null,
    tenders: tenders || [],
    internalCents: (tenders || []).filter((t) => t.internal).reduce((sum, t) => sum + Number(t.amountCents || 0), 0),
    label: tenders && tenders.length ? tenders.map((t) => (t.internal ? `${methodLabel(t.method)} (caisse interne)` : methodLabel(t.method))).join(' · ') : 'Moyen non saisi',
    onTheBooks: Boolean(tenders && tenders.length) && !tenders.some((t) => t.internal),
    hasCard: Boolean(tenders && tenders.some((t) => t.method === 'card')),
  };
}

// specs/resources/outside-booking-client-record.md rules 1, 3 — an outside booking has a client record, and that client an e-mail (the guest is only reached
// through it). A session dated before today (Europe/Paris) may be saved without one, so an old visit can be corrected without finding the address.
const CLIENT_REQUIRED_MESSAGE = 'Choisissez ou créez le client de la séance.';
const CLIENT_EMAIL_MESSAGE = 'Ajoutez l\'e-mail du client : il est obligatoire pour une séance hors séjour.';

// Rule 15 — what an issued invoice states. A cancelled invoice (A2) frees the booking again.
const FROZEN_FIELDS = ['date', 'startTime', 'endTime', 'offeredMinutes', 'clientId', 'propertyId', 'reservationId'];
const FROZEN_MESSAGE = 'Facturée : à annuler dans Qonto avant de modifier.';
const isFrozen = (row) => Boolean(row && row.qontoInvoiceId) && !row.invoiceCancelledAt;

/** Rule 50 — what a Qonto client was created with (name, billing address, country: session-booking-billing-address rule 7; a French one keeps its digest), as one comparable digest. */
const qontoClientIdentity = (who) => crypto.createHash('sha256')
  .update(JSON.stringify([who.lastName, who.firstName, who.street, who.postcode, who.city, who.countryCode || 'FR']))
  .digest('hex');

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const PAID_MESSAGE = 'Payée : retirer d’abord le paiement enregistré.';
// Rule 36 — what moves the price of a booking; anything else (notes, client, address) never reprices a paid one.
const PRICED_FIELDS = ['date', 'startTime', 'endTime', 'propertyId', 'reservationId', 'offeredMinutes'];
const sameValue = (a, b) => String(a ?? '') === String(b ?? '');
// Rule 6 — only a new date or a new start replaces the weekend window a booking was sold with; a new end, party or offered time keeps it.
const slotMovedFrom = (existing, next) => !sameValue(next.date, existing.date) || !sameValue(next.startTime, existing.startTime);
const pricedMovedFrom = (existing, next) => PRICED_FIELDS.some((field) => !sameValue(next[field], field === 'offeredMinutes' ? Number(existing.offeredMinutes) || 0 : existing[field]));
const todayInParis = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(now);

/**
 * @param {object} database
 * @param {object} [options]
 * @param {() => number} [options.standaloneVatRate] the « TVA des ventes hors séjour » setting, in percent (rule 5)
 * @param {() => Date} [options.now]
 */
function createModel(database, { standaloneVatRate = () => 20, now = () => new Date(), visits = null } = {}) {
  // specs/resources/hourly-weekend-window.md rule 6 — the weekend window a booking was priced with. A schema built by hand (a suite) may not carry the column: nothing is written then.
  let windowColumn = false;
  const hasWindowColumn = () => {
    if (!windowColumn) windowColumn = database.prepare('PRAGMA table_info(resource_bookings)').all().some((column) => column.name === 'weekendWindow');
    return windowColumn;
  };
  // The resource as a booking is priced: with the window it was sold with (a stored snapshot, a voucher's or an order's) instead of the resource's current one.
  const withWindow = (resource, snapshot) => (snapshot && normalizeWindow(snapshot) ? { ...resource, hourlyWeekendWindow: snapshot } : resource);
  const snapshotOf = (resource, snapshot = null) => JSON.stringify(windowOf(withWindow(resource, snapshot)));
  // Bound to the same database handle so the test factory and production agree on what « occupied » is.
  const occupancyModel = resourceOccupancyModel.create(database);
  // The outside-visit spec rule 34 — a booking whose money lives on a sale document (`saleRef`) reads it from there: the visit model asks the core.
  const visitsOf = (row) => (visits && row && row.saleRef ? visits() : null);
  const refusalError = (refusal) => Object.assign(new Error('refused'), { refusal });

  /**
   * The booking as the screens read it (rules 11, 19, 28): its own payment columns, or, when its money is on a document, the document's figures
   * (`visit`: total, paid, remaining, from SETTLEMENT) and its payments; `cardState` is the planning chip (rule 22).
   */
  function enrich(row) {
    const b = enrichBooking(row);
    const visit = visitsOf(b);
    const money = visit ? visit.moneyOf(b) : null;
    if (money) {
      b.visit = {
        saleRef: b.saleRef, totalCents: money.totalCents, paidCents: money.paidCents, remainingCents: money.remainingCents,
      };
      if (!b.paid) {
        const last = money.payments[money.payments.length - 1];
        b.paid = money.remainingCents === 0 && money.payments.length > 0;
        b.payment = money.payments.length ? paymentView(money.payments.flatMap((p) => p.tenders), last.paidAt) : null;
      }
    }
    b.noShow = Boolean(b.noShowAt);
    b.cardState = bookingCardState(b);
    Object.assign(b, preparationOf(b, money));
    b.equipment = equipmentToPrepare(b);
    return b;
  }

  /** Rule 22 — the equipment to hand out for an outside session: the whole party (the included units are handed out too), shown only when the resource has an equipment and the party is known. */
  function equipmentToPrepare(b) {
    if (b.reservationId || !(Number(b.people) > 0)) return null;
    const resource = database.prepare('SELECT equipmentArticleRef, equipmentIncludedExternal FROM read_resources WHERE id = ?').get(b.resourceId);
    const found = resource ? createEquipment({ db: database }).of(resource) : null;
    return found ? { label: found.label, count: Number(b.people) } : null;
  }

  /**
   * The preparation ticket of an outside booking's planning card (specs/gift-vouchers/gift-voucher-campaigns.md rule 35): every option of the booking's sale, whoever paid it, and a
   * badge per instrument that paid in advance — the instrument's own label, read from its tender, never named here. Empty for a booking with no sale document.
   */
  function preparationOf(b, money) {
    if (!money) return { options: [], badges: [] };
    const options = money.document.lines
      .filter((line) => !line.fulfilmentRef && line.status !== 'cancelled' && line.source !== 'paidElsewhere')
      .map((line) => ({ label: line.label, quantity: line.quantity }));
    const labels = [...new Set(sdk.coreModule('standaloneSale').paidByOf(money.saleId).filter((paid) => paid.kind === 'prepaid').map((paid) => paid.label))];
    return { options, badges: labels.map((label) => ({ label })) };
  }

  /**
   * The price of a booking and how it is made up — the one function behind the preview and the stored
   * `totalPrice` (specs/resources/resource-supplements-total-server-side.md rule 1). Pure read.
   */
  // Rule 5 — the VAT a booking is sold with: none when the instance is out of VAT, the « TVA des ventes hors séjour »
  // setting for a guest with no lodging reservation, the stay's own rate otherwise.
  function vatFor({ reservationId, date }) {
    const vatRegime = sdk.coreModule('vatRegimeModel');
    let regime;
    try {
      regime = reservationId
        ? vatRegime.forRow(database, { id: Number(reservationId) })
        : vatRegime.forRow(database, { newSale: true, startDate: date });
    } catch {
      // A minimal schema without the core's settings: the plugin's own rate for a sale outside a stay.
      return { rate: reservationId ? null : standaloneVatRate() };
    }
    if (!regime || regime.regime === 'not_subject') return { rate: null };
    return { rate: reservationId ? Number(regime.rate) : standaloneVatRate() };
  }

  /**
   * The price of a booking and how it is made up — the one function behind the preview, the stored `totalPrice` and
   * the invoice (specs/resources/resource-booking-pricing-and-invoicing.md rules 3-10). Pure read.
   */
  // `frozenVat` (rule 35): the rate a paid booking was sold with — `{ rate }`, `rate: null` when not subject.
  // `stored` (rule 74): the booking's own row, for a read of a booking already sold — a row priced before the one hourly grid keeps its free
  // hour on the band it fell in; a draft, a new booking or a booking whose slot or party moved is priced on the one grid.
  function breakdownOf({ resource, startTime, endTime, propertyId, reservationId, offeredMinutes = 0, date, frozenVat = null, stored = null, fresh = false, window = null }) {
    const pid = Number(propertyId || 0);
    const lodging = Boolean(reservationId) || pid > 0;
    const override = pid > 0 ? sdk.coreModule('catalogue').resourcePriceOverride(database, resource.id, pid) || null : null;
    const vat = frozenVat || vatFor({ reservationId, date });
    const priced = priceBookingLines({
      // Rules 6-8 — a booking already sold is priced with the window it carries until its date or start moves (`fresh` included: the fiche and the SAS read it too); `window` is that kept snapshot when another priced field moved.
      resource: withWindow(resource, window || (stored ? stored.weekendWindow : null)), startTime, endTime, override, external: !reservationId, offeredMinutes: Number(offeredMinutes) || 0, vat,
      freeHourAtDayRate: stored ? Number(stored.freeHourAtDayRate) === 1 : true,
      // A booking that carries a lodging (with or without a stay) is priced on the week grid, its free minutes valued there — as before the weekend grid existed.
      date: lodging ? null : date,
      lodging,
      // The price path is a fact of the booking (`engineRated`), written when it is made or moved: a row of before keeps its way of pricing through every save that does not move it.
      engineRated: stored ? Number(stored.engineRated) === 1 : true,
      judgeBands: !(stored && stored.id),
    });
    // A booking sold on a document keeps that document's session figure wherever it is read, as long as it does not move (`fresh` asks what the slot is worth now).
    const sold = !fresh && !priced.refusal && stored && stored.id ? documentFigureOf(stored.id) : null;
    return sold ? withDocumentFigure(priced, sold, vat) : priced;
  }

  // The session of a booking sold on a document (a website session, a voucher use, an arrival visit): what the document charges for it, as the booking's one figure.
  function documentFigureOf(id) {
    const row = rawById(id);
    const visit = visitsOf(row);
    return visit && !isPaid(row) ? visit.sessionFigureOf(row) : null;
  }

  function withDocumentFigure(priced, figure, vat) {
    const total = figure.totalCents / 100;
    return {
      ...priced,
      total,
      lines: figure.lines,
      vat: vatOf(total, vat),
      documentFigure: true,
    };
  }

  // An outside band with no price (a first hour at 0 or empty) is refused by the save and the preview: the answer of a refused booking, never a 0 € price.
  const notSold = (priced) => ({ error: priced.refusal, status: 409, code: 'BAND_NOT_SOLD' });

  // Rule 35 — the VAT of a paid booking is the one frozen with its payment.
  const frozenVatOf = (row) => (row && isPaid(row) && row.paymentRecordedAt ? { rate: row.paidVatRate === null || row.paidVatRate === undefined ? null : Number(row.paidVatRate) } : null);

  // Rule 9 — offered time is judged against the duration and the property's free minutes.
  function offeredCheck({ resource, startTime, endTime, propertyId, reservationId, offeredMinutes, date }) {
    const free = breakdownOf({ resource, startTime, endTime, propertyId, reservationId, offeredMinutes: 0, date });
    const message = offeredRefusal(offeredMinutes, {
      durationMinutes: free.durationMinutes, freeMinutesApplied: free.freeMinutesApplied, perHour: resource.priceType === 'per_hour',
    });
    return message ? refused(message) : null;
  }

  // The refusals shared by the preview and the commit: a real day inside the date window (unless it is the
  // edited booking's stored day, specs/tech/reservations-backend-mvc.md rule 13, reading of 2026-11-02), minimum
  // duration, then capacity — the booking itself excluded when it is edited.
  function checkBookable({ resource, date, startTime, endTime, excludeId = null, storedDate, storedTimes, excludeHoldRef = null }) {
    const dateError = sdk.coreModule('stayDates').entryDateMessage(date, { stored: storedDate });
    if (dateError) return { error: dateError, status: 400 };
    // Rule 23, reading of 2026-11-05 — a booking ends after it starts; only the stored pair (same day, start and end) sent back is exempt.
    const storedPair = Boolean(storedTimes) && String(date) === String(storedDate) && storedTimes.startTime === startTime && storedTimes.endTime === endTime;
    if (!storedPair && toMinutes(endTime) <= toMinutes(startTime)) {
      return { error: 'L’heure de fin doit suivre l’heure de début.', status: 400 };
    }
    const duration = Math.max(0, toMinutes(endTime) - toMinutes(startTime));
    const minUsage = minimumUsageMinutes(resource);
    if (!storedPair && minUsage > 0 && duration < minUsage) {
      return { error: `Durée minimale ${minUsage} min requise`, status: 400 };
    }
    const turnover = Number(resource.turnoverMinutes || 0);
    if (countConflicts(resource.id, date, startTime, endTime, turnover, excludeId, excludeHoldRef) >= resource.quantity) {
      return { error: 'Créneau non disponible (capacité atteinte)', status: 409 };
    }
    return null;
  }

  /**
   * specs/resources/resource-supplements-total-server-side.md rules 1, 4, 5 — prices a booking draft
   * `{ resourceId, bookingId, date, startTime, endTime, propertyId }` without writing anything.
   * Returns the breakdown, or `{ error, status }` with the very refusals the commit would give.
   */
  function priceBooking(draft = {}, { fresh = false } = {}) {
    const { resourceId, bookingId, date, startTime, endTime, propertyId, offeredMinutes = 0 } = draft;
    if (!resourceId || !date || !startTime || !endTime) {
      return { error: 'resourceId, date, startTime, endTime sont requis', status: 400 };
    }
    if (positiveId(resourceId) === null || (!notSent(bookingId) && positiveId(bookingId) === null)) return refused('Identifiant invalide.');
    const shape = shapeRefusal({ date, startTime, endTime }) || linkRefusal({ propertyId });
    if (shape) return shape;
    const resource = getResourceForBooking(positiveId(resourceId));
    if (!resource) return { error: 'Ressource non trouvée', status: 404 };
    let reservationId = null;
    let storedDate;
    let storedTimes;
    let frozenVat = null;
    let stored = null;
    let existing = null;
    let keptWindow = null;
    if (!notSent(bookingId)) {
      existing = database.prepare('SELECT * FROM resource_bookings WHERE id = ?').get(bookingId);
      if (!existing) return { error: 'Réservation non trouvée', status: 404 };
      if (Number(existing.resourceId) !== Number(resourceId)) return { error: 'Réservation d’une autre ressource', status: 400 };
      reservationId = existing.reservationId;
      storedDate = existing.date;
      storedTimes = existing;
      frozenVat = frozenVatOf(existing);
      // The preview prices the move whatever its lock: the warning is the save's (guest-bath-session-move rule 8), so the form can still be saved to be warned.
      const locked = moveLockRefusal({ existing, resource, date, startTime, confirmed: true });
      if (locked) return locked;
      const draftPriced = { date, startTime, endTime, propertyId: propertyId || null, reservationId: existing.reservationId, offeredMinutes: Number(offeredMinutes) || 0 };
      if (!pricedMovedFrom(existing, draftPriced)) stored = existing;
      if (!slotMovedFrom(existing, draftPriced)) keptWindow = existing.weekendWindow || null;
    }
    const refusal = checkBookable({ resource, date, startTime, endTime, excludeId: bookingId || null, storedDate, storedTimes })
      || offeredCheck({ resource, startTime, endTime, propertyId, reservationId, offeredMinutes, date });
    if (refusal) return refusal;
    const priced = breakdownOf({
      resource, startTime, endTime, propertyId, reservationId, offeredMinutes, date, frozenVat, stored, fresh, window: keptWindow,
    });
    if (priced.refusal) return notSold(priced);
    // A session offered at the visit stays offered when the booking moves (the document re-prices its line as offered): the preview of the move says what the save will store.
    const moveVisit = existing && !stored && !fresh && !isPaid(existing) ? visitsOf(existing) : null;
    const settledMove = moveVisit?.movedSessionRefusal(existing);
    if (settledMove) return settledMove;
    const offeredAtVisit = moveVisit ? moveVisit.offeredSessionFigure(existing) : null;
    return offeredAtVisit ? withDocumentFigure(priced, offeredAtVisit, priced.vat) : priced;
  }

  // Rule 15 — what the screen showed is compared with what is stored, never enforced.
  function totalWarning(displayedTotal, stored) {
    if (displayedTotal === undefined || displayedTotal === null || displayedTotal === '') return null;
    const displayed = Number(displayedTotal);
    if (!Number.isFinite(displayed) || Math.abs(displayed - stored) < 0.01) return null;
    return { code: 'BOOKING_TOTAL_DIFFERED', displayed: roundMoney(displayed), stored };
  }

  // Minimum billable/usable duration (per-hour minimum or complex slot duration).
  function minimumUsageMinutes(resource) {
    return resource.priceType === 'per_hour'
      ? Math.max(Number(resource.minimumUsageMinutes || 0), resource.isComplex ? Number(resource.slotDuration || 0) : 0)
      : (resource.isComplex ? Number(resource.slotDuration || 0) : 0);
  }

  // Count everything overlapping (turnover buffer included) on a date, optionally excluding one
  // booking. Delegates to `resourceOccupancyModel` so guest sessions count too: this predicate used to
  // read `resource_bookings` alone, which let a standalone booking be created straight on top of a
  // reservation's session (specs/resources/hourly-resource-quantity-and-sas-scheduling.md §1 defect 4).
  function countConflicts(resourceId, date, startTime, endTime, turnover, excludeId, excludeHoldRef = null) {
    return occupancyModel.countConflicts({
      resourceId, date, startTime, endTime, turnover, excludeBookingId: excludeId, excludeHoldRef,
    });
  }

  // Rule 23 — what a booking links to: not sent, or a row that exists; a stored link sent back is not re-judged.
  const LINKS = [
    ['clientId', 'read_clients', 'Client non trouvé'],
    ['propertyId', 'read_properties', 'Logement non trouvé'],
  ];
  // Rules 1, 3 — judged where the booking is written: the client is the server's to demand, the fiche only says it earlier.
  // Rule 3 (decided 2026-12-10) — the e-mail is demanded on a creation, on a client changed, and on the fiche's own save (`requireEmail`); an arrival SAS, a planning move or any other update of a session whose client has none passes.
  function clientRefusal({ reservationId, clientId, date, requireEmail = true }) {
    if (!notSent(reservationId)) return null;
    const id = positiveId(clientId);
    const client = id === null ? null : database.prepare('SELECT email FROM read_clients WHERE id = ?').get(id);
    if (!client) return { error: CLIENT_REQUIRED_MESSAGE, status: 400, code: 'CLIENT_REQUIRED', field: 'client' };
    const past = typeof date === 'string' && date < todayInParis(now());
    const email = String(client.email || '').trim();
    if (requireEmail && !past && !(isValidEmailAddress(email))) return { error: CLIENT_EMAIL_MESSAGE, status: 400, code: 'CLIENT_EMAIL_REQUIRED', field: 'client.email' };
    return null;
  }

  function linkRefusal(payload, stored = null) {
    // Rule 46 (R36-DB-L2) — a booking is a sale outside any stay: no screen links one to a stay, and money taken on such a
    // link would be booked nowhere. A stored link sent back unchanged passes.
    if (!notSent(payload.reservationId) && !(stored && payload.reservationId === stored.reservationId)) {
      return { error: STAY_LINK_MESSAGE, status: 400, code: 'BOOKING_STAY_LINK' };
    }
    for (const [field, table, missing] of LINKS) {
      const value = payload[field];
      if (notSent(value) || (stored && value === stored[field])) continue;
      const id = positiveId(value);
      if (id === null) return refused('Identifiant invalide.');
      if (!database.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id)) return { error: missing, status: 404 };
    }
    return null;
  }

  function getResourceForBooking(resourceId) {
    return database.prepare('SELECT * FROM read_resources WHERE id = ?')
      .get(resourceId);
  }

  function listPlanningEvents(from, to) {
    return database.prepare(`${JOIN_QUERY} WHERE rb.date >= ? AND rb.date <= ? ORDER BY rb.date, rb.startTime`)
      .all(from, to).map(enrich);
  }

  function getOccupiedSlots(resourceId, date) {
    const bookings = database.prepare(`
      SELECT rb.id, rb.startTime, rb.endTime, r.turnoverMinutes, c.firstName, c.lastName
      FROM resource_bookings rb
      LEFT JOIN read_resources r ON rb.resourceId = r.id
      LEFT JOIN read_clients c ON rb.clientId = c.id
      WHERE rb.resourceId = ? AND rb.date = ?
      ORDER BY rb.startTime
    `).all(resourceId, date);
    const held = occupancyModel.listHolds({ resourceId, from: date, to: date });
    const turnover = held.length ? Number((database.prepare('SELECT turnoverMinutes FROM read_resources WHERE id = ?').get(Number(resourceId)) || {}).turnoverMinutes || 0) : 0;
    return [
      ...bookings.map((b) => ({
        id: b.id,
        startTime: b.startTime,
        endTime: b.endTime,
        turnover: Number(b.turnoverMinutes || 0),
        description: [b.firstName, b.lastName].filter(Boolean).join(' ') || 'Client externe',
      })),
      ...held.map((h) => ({
        id: null, startTime: h.start, endTime: h.end, turnover, description: h.label || HELD_SLOT,
      })),
    ];
  }

  /**
   * Everything occupying the resource over the window — standalone bookings AND the sessions placed
   * on reservations — each tagged `kind`. The planning page used to fetch the two separately and merge
   * them in React (a fat-backend violation, and a second definition of « occupied » that could drift
   * from the one the writer enforces). Reservation sessions come back read-only: they belong to a
   * booking, and are edited from its fiche or from the arrival SAS.
   * See specs/resources/hourly-resource-quantity-and-sas-scheduling.md §3.5 rule 29.
   */
  function listForResource({ resourceId, date, weekStart }) {
    const from = weekStart || date;
    const to = weekStart ? addDays(weekStart, 6) : date;
    const bookings = (weekStart
      ? database.prepare(`${JOIN_QUERY} WHERE rb.resourceId = ? AND rb.date >= ? AND rb.date < ? ORDER BY rb.date, rb.startTime`)
        .all(resourceId, weekStart, addDays(weekStart, 7))
      : database.prepare(`${JOIN_QUERY} WHERE rb.resourceId = ? AND rb.date = ? ORDER BY rb.startTime`)
        .all(resourceId, date)
    ).map((b) => ({ ...enrich(b), kind: 'booking' }));

    return [...bookings, ...listReservationSessions({ resourceId, from, to }), ...listHeldSlots({ resourceId, from, to })]
      .sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.startTime).localeCompare(String(b.startTime)));
  }

  /**
   * The guest sessions of the window, shaped like a booking row so the planning can render one list.
   * Unlike `resourceOccupancyModel` (which feeds conflict checks and the guest-facing SAS picker, and
   * deliberately carries no identity), this is the OPERATOR's planning: it names the client, exactly
   * as the standalone bookings beside it do.
   */
  function listReservationSessions({ resourceId, from, to }) {
    let rows;
    try {
      rows = database.prepare(`
        SELECT rr.reservationId, rr.sessions,
               r.name AS resourceName, r.turnoverMinutes,
               COALESCE(c.firstName, '') AS firstName, COALESCE(c.lastName, '') AS lastName,
               COALESCE(p.name, '') AS propertyName
        FROM read_reservation_resources rr
        JOIN read_resources r ON r.id = rr.resourceId
        JOIN read_reservations res ON res.id = rr.reservationId
        LEFT JOIN read_clients c ON c.id = res.clientId
        LEFT JOIN read_properties p ON p.id = res.propertyId
        WHERE rr.resourceId = ? AND res.kind = 'reservation'
          AND rr.sessions IS NOT NULL AND TRIM(rr.sessions) != ''
      `).all(resourceId);
    } catch { return []; } // `sessions` column absent in minimal test schemas
    const out = [];
    for (const row of rows) {
      for (const session of occupancyModel.parseSessions(row.sessions)) {
        if (session.date < from || session.date > to) continue;
        out.push({
          id: `session-${row.reservationId}-${session.date}-${session.start}`,
          kind: 'session',
          reservationId: Number(row.reservationId),
          resourceId: Number(resourceId),
          resourceName: row.resourceName,
          date: session.date,
          startTime: session.start,
          endTime: session.end,
          turnoverMinutes: Number(row.turnoverMinutes || 0),
          propertyName: row.propertyName,
          displayName: [row.firstName, row.lastName].filter(Boolean).join(' ') || 'Client',
          paid: false,
        });
      }
    }
    return out;
  }

  /**
   * The slots a guest order awaiting payment holds (specs/guest-app/guest-app.md rule 35), shaped like a guest session —
   * read-only, opening the stay's fiche — so the operator sees the slot taken before the money arrives.
   */
  function listHeldSlots({ resourceId, from, to }) {
    const holds = occupancyModel.listHolds({ resourceId, from, to });
    if (!holds.length) return [];
    const resource = database.prepare('SELECT name, turnoverMinutes FROM read_resources WHERE id = ?').get(Number(resourceId)) || {};
    return holds.map((hold) => ({
      id: `hold-${hold.reservationId || 0}-${hold.date}-${hold.start}`,
      kind: 'session',
      held: true,
      reservationId: hold.reservationId,
      resourceId: Number(resourceId),
      resourceName: resource.name,
      date: hold.date,
      startTime: hold.start,
      endTime: hold.end,
      turnoverMinutes: Number(resource.turnoverMinutes || 0),
      propertyName: '',
      displayName: hold.label || HELD_SLOT,
      paid: false,
    }));
  }

  function findById(id) {
    const booking = database.prepare(`${JOIN_QUERY} WHERE rb.id = ?`).get(id);
    return booking ? enrich(booking) : null;
  }

  // `excludeHoldRef` (specs/gift-vouchers/gift-voucher-campaigns.md rule 29): the hold this booking consumes does not block it. Never read from a request body.
  function createBooking(payload, { excludeHoldRef = null, weekendWindow = null } = {}) {
    const { resourceId, reservationId, clientId, propertyId, date, startTime, endTime, notes } = payload;
    const offeredMinutes = Number(payload.offeredMinutes) || 0;
    if (!resourceId || !date || !startTime || !endTime) {
      return { error: 'resourceId, date, startTime, endTime sont requis', status: 400 };
    }
    if (positiveId(resourceId) === null) return refused('Identifiant invalide.');
    const shape = shapeRefusal(payload) || linkRefusal(payload);
    if (shape) return shape;
    const resource = getResourceForBooking(positiveId(resourceId));
    if (!resource) return { error: 'Ressource non trouvée', status: 404 };

    const refusal = checkBookable({ resource, date, startTime, endTime, excludeHoldRef })
      || offeredCheck({ resource, startTime, endTime, propertyId, reservationId, offeredMinutes: payload.offeredMinutes, date });
    if (refusal) return refusal;

    // A voucher's or an order's booking is priced, and carries, the weekend window it was sold with (rules 8-9); any other takes the one in force. An internal option, never read from a request body.
    const sellingResource = withWindow(resource, weekendWindow);
    const priced = breakdownOf({ resource: sellingResource, startTime, endTime, propertyId, reservationId, offeredMinutes, date });
    if (priced.refusal) return notSold(priced);
    const totalPrice = priced.total;
    const clientIssue = clientRefusal({ reservationId, clientId, date });
    if (clientIssue) return clientIssue;
    // Rule 5 of specs/resources/per-person-equipment.md — a booking made with no stay declares its people: they price its equipment.
    const people = reservationId || notSent(payload.people) ? null : peopleOf(payload.people);
    if (!reservationId && !notSent(payload.people) && people === null) return { ...refused('Nombre de personnes invalide.'), code: 'PEOPLE_INVALID' };
    const result = database.prepare(
      'INSERT INTO resource_bookings (resourceId, reservationId, clientId, propertyId, date, startTime, endTime, notes, totalPrice, paid, offeredMinutes, freeHourAtDayRate, engineRated) VALUES (?,?,?,?,?,?,?,?,?,0,?,1,1)'
    ).run(resource.id, reservationId || null, clientId || null, propertyId || null, date, startTime, endTime, notes || '', totalPrice, offeredMinutes);
    if (people !== null) database.prepare('UPDATE resource_bookings SET people = ? WHERE id = ?').run(people, result.lastInsertRowid);
    if (hasWindowColumn() && resource.priceType === 'per_hour') database.prepare('UPDATE resource_bookings SET weekendWindow = ? WHERE id = ?').run(snapshotOf(resource, weekendWindow), result.lastInsertRowid);
    return { ok: true, id: result.lastInsertRowid, totalPrice, warning: totalWarning(payload.displayedTotal, totalPrice) };
  }

  // Resource-ignition-task rule 9, warned by guest-bath-session-move rule 8 — a session whose ignition time has passed, or whose « Démarrer » is ticked, is not moved
  // before the operator confirms: the save answers 409 SESSION_MOVE_LOCKED (and so does the preview), the confirmed one (`confirmHeatingMove: true`) passes.
  const moveLockConfirmed = (body) => sdk.coreModule('sessionMoveLock').confirmedMove(body);

  function moveLockRefusal({ existing, resource, date, startTime, confirmed = false }) {
    const moveLock = sdk.coreModule('sessionMoveLock');
    if (confirmed) return null;
    const startMoved = String(date) !== String(existing.date) || formatTimeShort(startTime) !== formatTimeShort(existing.startTime);
    if (!startMoved || !moveLock.isLocked({
      date: existing.date, start: existing.startTime, ignited: Boolean(existing.ignitionDoneAt), heatUpMinutes: resource.heatUpMinutes, now: now(),
    })) return null;
    return { error: moveLock.MESSAGE, status: 409, code: moveLock.CODE };
  }

  function update(id, payload, { ficheSave = false } = {}) {
    const existing = database.prepare('SELECT * FROM resource_bookings WHERE id = ?').get(id);
    if (!existing) return { error: 'Réservation non trouvée', status: 404 };
    const shape = shapeRefusal(payload, existing) || linkRefusal(payload, existing);
    if (shape) return shape;
    // Rule 15 — an invoiced booking keeps everything its invoice states; only the notes move.
    if (isFrozen(existing)) {
      const moved = FROZEN_FIELDS.some((field) => payload[field] !== undefined && String(payload[field] ?? '') !== String(existing[field] ?? ''));
      if (moved) return { error: FROZEN_MESSAGE, status: 409, code: 'BOOKING_INVOICED' };
      if (payload.notes !== undefined) {
        database.prepare("UPDATE resource_bookings SET notes = ?, updatedAt = datetime('now') WHERE id = ?").run(payload.notes ?? '', id);
      }
      return { ok: true, totalPrice: existing.totalPrice, warning: null };
    }

    const { reservationId, clientId, propertyId, date, startTime, endTime, notes } = payload;
    const newDate = date !== undefined ? date : existing.date;
    const newStart = startTime !== undefined ? startTime : existing.startTime;
    const newEnd = endTime !== undefined ? endTime : existing.endTime;

    const resource = getResourceForBooking(existing.resourceId);
    if (!resource) return { error: 'Ressource non trouvée', status: 404 };
    const locked = moveLockRefusal({ existing, resource, date: newDate, startTime: newStart, confirmed: moveLockConfirmed(payload) });
    if (locked) return locked;

    const nextPropertyId = propertyId !== undefined ? propertyId : existing.propertyId;
    const nextReservationId = reservationId !== undefined ? (reservationId || null) : existing.reservationId;
    const nextOffered = payload.offeredMinutes !== undefined ? payload.offeredMinutes : existing.offeredMinutes;
    const next = { date: newDate, startTime: newStart, endTime: newEnd, propertyId: nextPropertyId, reservationId: nextReservationId, offeredMinutes: Number(nextOffered) || 0 };
    const pricedMoved = pricedMovedFrom(existing, next);
    const startMoved = slotMovedFrom(existing, next);
    let totalPrice;
    let freeHourAtDayRate = existing.freeHourAtDayRate ?? null;
    let engineRated = existing.engineRated ?? null;
    // Rule 6 — the window is replaced only when the date or the start moves; any other save keeps the one the booking was sold with.
    let weekendWindow = existing.weekendWindow ?? null;
    if (isPaid(existing) && !pricedMoved) {
      // Rule 36 — a paid booking whose slot does not move keeps the total its payment covers, whatever the tariff now.
      totalPrice = Number(existing.totalPrice);
    } else {
      const refusal = checkBookable({ resource, date: newDate, startTime: newStart, endTime: newEnd, excludeId: id, storedDate: existing.date, storedTimes: existing })
        || offeredCheck({ resource, startTime: newStart, endTime: newEnd, propertyId: nextPropertyId, reservationId: nextReservationId, offeredMinutes: nextOffered, date: newDate });
      if (refusal) return refusal;
      // specs/pricing/pricing-components.md §3 rule 74 — only the operator moving the slot or the party puts a booking on the one hourly grid; any other
      // save of an unpaid booking re-prices it as before (rule 36 reading), its free hour still valued as it was sold.
      if (pricedMoved) {
        freeHourAtDayRate = 1;
        engineRated = 1;
        if (startMoved || !weekendWindow) weekendWindow = resource.priceType === 'per_hour' ? snapshotOf(resource) : null;
      }
      const priced = breakdownOf({
        resource, startTime: newStart, endTime: newEnd, propertyId: nextPropertyId, reservationId: nextReservationId, offeredMinutes: nextOffered, date: newDate,
        stored: pricedMoved ? { freeHourAtDayRate, engineRated } : { id, freeHourAtDayRate, engineRated, weekendWindow },
        window: weekendWindow,
      });
      if (priced.refusal) return notSold(priced);
      totalPrice = priced.total;
      // Rule 12 — a recorded payment covers the total it was taken for: a price that moves takes it back.
      if (isPaid(existing) && Math.abs(Number(existing.totalPrice) - totalPrice) >= 0.005) {
        return { error: 'Le prix change : retirer d’abord le paiement enregistré.', status: 409, code: 'BOOKING_PAID' };
      }
    }

    const clientChanged = clientId !== undefined && positiveId(clientId) !== positiveId(existing.clientId);
    const clientIssue = clientRefusal({
      reservationId: nextReservationId, clientId: clientId !== undefined ? clientId : existing.clientId, date: newDate, requireEmail: ficheSave || clientChanged,
    });
    if (clientIssue) return clientIssue;

    // Loop t1 AV-2 (outside-visit rule 8) — the visit's document names the booking's client: a client changed on the booking is the document's too
    // (the « Passage » client when the booking names none), until it is invoiced.
    const clientMoved = clientId !== undefined && Number(clientId || 0) !== Number(existing.clientId || 0);
    const followClient = () => {
      const saleId = clientMoved && /^standalone:\d+$/.test(String(existing.saleRef || '')) ? Number(String(existing.saleRef).split(':')[1]) : null;
      if (!saleId) return;
      const passage = database.prepare('SELECT id FROM read_clients WHERE COALESCE(isPassage, 0) = 1 ORDER BY id LIMIT 1').get();
      database.prepare('UPDATE standalone_sales SET clientId = ?, version = version + 1 WHERE id = ? AND invoiceNumber IS NULL')
        .run(clientId || (passage ? passage.id : null), saleId);
    };
    const write = () => { writeRow(); followClient(); };
    // Rule 8 — the « Démarrer » tick follows the day: kept on the same day, cleared on another.
    const clearTick = () => {
      if (existing.ignitionDoneAt && String(newDate) !== String(existing.date)) database.prepare('UPDATE resource_bookings SET ignitionDoneAt = NULL WHERE id = ?').run(id);
    };
    const writeWindow = () => {
      if (pricedMoved && hasWindowColumn()) database.prepare('UPDATE resource_bookings SET weekendWindow = ? WHERE id = ?').run(weekendWindow, id);
    };
    const writeRow = () => { writeRowSql(); writeWindow(); clearTick(); };
    const writeRowSql = () => database.prepare(
      "UPDATE resource_bookings SET reservationId=?,clientId=?,propertyId=?,date=?,startTime=?,endTime=?,notes=?,totalPrice=?,offeredMinutes=?,freeHourAtDayRate=?,engineRated=?,updatedAt=datetime('now') WHERE id=?"
    ).run(
      reservationId !== undefined ? (reservationId || null) : existing.reservationId,
      clientId !== undefined ? (clientId || null) : existing.clientId,
      propertyId !== undefined ? (propertyId || null) : existing.propertyId,
      newDate, newStart, newEnd,
      notes !== undefined ? (notes ?? '') : existing.notes,
      totalPrice,
      Number(nextOffered) || 0,
      freeHourAtDayRate,
      engineRated,
      id,
    );

    const visit = visitsOf(existing);
    const slotMoved = existing.date !== newDate || existing.startTime !== newStart || existing.endTime !== newEnd;
    const writeMoved = () => {
      write();
      if (visit && slotMoved) visit.history(existing, `Séance déplacée : ${existing.date} ${existing.startTime}–${existing.endTime} → ${newDate} ${newStart}–${newEnd}`);
    };
    if (!visit || !pricedMoved) database.transaction(writeMoved)();
    else {
      // The outside-visit spec, edge case « booking moved after the arrival » — its session line follows while unpaid, in the same transaction.
      try {
        database.transaction(() => {
          writeMoved();
          const repriced = visit.repriceSession(rawById(id));
          if (repriced.error) throw refusalError(repriced);
          // The document keeps its own session figure (a session offered at the visit stays at 0 € though it moved): it is the booking's one figure.
          const figure = documentFigureOf(id);
          if (figure) {
            totalPrice = figure.totalCents / 100;
            database.prepare('UPDATE resource_bookings SET totalPrice = ? WHERE id = ?').run(totalPrice, id);
          }
        })();
      } catch (err) {
        if (err && err.refusal) return err.refusal;
        throw err;
      }
    }
    return { ok: true, totalPrice, warning: totalWarning(payload.displayedTotal, totalPrice) };
  }

  /**
   * Rule 26 — the people of a session: a whole number from 1 to 100, or none. For a resource with no equipment per person it moves no price and no invoice, so an invoiced booking
   * takes it too. With one (specs/resources/per-person-equipment.md rule 24) it re-prices the visit's equipment, never below the people already paid for, and a voucher's are locked.
   */
  function setPeople(id, people, { actor = null } = {}) {
    const row = database.prepare('SELECT * FROM resource_bookings WHERE id = ?').get(id);
    if (!row) return { error: 'Non trouvée', status: 404 };
    const value = notSent(people) ? null : peopleOf(people);
    if (value === null && !notSent(people)) return refused('Nombre de personnes invalide.');
    const visit = visits && !row.reservationId ? visits() : null;
    if (visit && visit.equipmentOwed(row)) {
      if (value === null) return { ...refused('Nombre de personnes à préciser.'), code: 'PEOPLE_REQUIRED' };
      if (isFrozen(row)) return { error: FROZEN_MESSAGE, status: 409, code: 'BOOKING_INVOICED' };
      const applied = visit.applyPeople(row, value, { actor });
      return applied.ok ? { ok: true, people: value } : { error: applied.error, status: applied.status, code: applied.code };
    }
    database.prepare("UPDATE resource_bookings SET people = ?, updatedAt = datetime('now') WHERE id = ?").run(value, id);
    return { ok: true, people: value };
  }

  function remove(id) {
    const existing = database.prepare('SELECT * FROM resource_bookings WHERE id = ?').get(id);
    if (!existing) return { error: 'Non trouvée', status: 404 };
    if (isFrozen(existing)) return { error: FROZEN_MESSAGE, status: 409, code: 'BOOKING_INVOICED' };
    // Rule 34 — a paid booking is a sale of the journal: its payment is taken back first, on purpose.
    if (isPaid(existing)) return { error: PAID_MESSAGE, status: 409, code: 'BOOKING_PAID' };
    const visit = visitsOf(existing);
    // The outside-visit spec rule 26 — deleting an unpaid visit cancels its document (lines cancelled, open link withdrawn); one holding money stays.
    try {
      database.transaction(() => {
        if (visit) {
          const cancelled = visit.cancelDocument(existing);
          if (cancelled.error) throw refusalError(cancelled);
        }
        database.prepare('DELETE FROM resource_bookings WHERE id = ?').run(id);
      })();
    } catch (err) {
      if (err && err.refusal) return err.refusal;
      throw err;
    }
    return { ok: true };
  }

  /**
   * Rule 36 — where a stored visit stands for the draft preview: whether it has arrived, whether its arrival complement is deferred, and the bucket each of its option lines was sold into
   * (`byArticle`), so a draft summary files every stored line where the fiche does. Null for a booking with no document yet.
   */
  function momentOf(id) {
    const row = rawById(id);
    const v = visitsOf(row);
    if (!v) return null;
    const document = v.documentOf(row);
    const byArticle = {};
    for (const line of document ? document.lines : []) {
      if (line.id != null && line.status !== 'cancelled' && !line.fulfilmentRef && line.source !== 'paidElsewhere' && line.articleKey) byArticle[line.articleKey] = visitBuckets.keyOf(line, false);
    }
    return { arrived: Boolean(row.arrivedAt), deferred: Number(row.arrivalDeferred) === 1, byArticle };
  }

  function rawById(id) {
    return database.prepare('SELECT * FROM resource_bookings WHERE id = ?').get(id) || null;
  }

  /**
   * Rules 11-12 — the payment of a booking, through the fiches' tender rules: the lines must cover the total, cash may
   * go to the caisse interne. Refused on an invoiced booking (its invoice states the payment).
   */
  function recordPayment(id, { tenders, paidAt } = {}) {
    const existing = rawById(id);
    if (!existing) return { error: 'Réservation non trouvée', status: 404 };
    if (isFrozen(existing)) return { error: FROZEN_MESSAGE, status: 409, code: 'BOOKING_INVOICED' };
    // Rule 46 — a stored row linked to a stay takes no money of its own: the stay's books do not read it.
    if (existing.reservationId) return { error: HAS_STAY_MESSAGE, status: 409, code: 'BOOKING_HAS_STAY' };
    // The outside-visit spec rule 34 — a booking whose money is on a document takes its payment there: the whole reste, allocated by SETTLEMENT.
    const visit = visitsOf(existing);
    if (visit) return visit.pay(existing, { tenders, paidAt, shortfall: null });
    const day = paidAt === undefined || paidAt === null || paidAt === '' ? todayInParis(now()) : paidAt;
    if (typeof day !== 'string' || !ISO_DAY.test(day) || sdk.coreModule('stayDates').entryDateMessage(day)) return refused('Date du paiement invalide.');
    const dueCents = Math.round(Number(existing.totalPrice || 0) * 100);
    if (dueCents <= 0) return refused('Rien à encaisser.');
    const check = sdk.coreModule('paymentTenders').validateSettlement({ tenders, dueCents, shortfall: null });
    if (!check.ok) return refused(check.error);
    // Rule 35 — the rate in force when the money is taken is the rate of the sale, in the journal and on the invoice.
    const { rate } = vatFor({ reservationId: existing.reservationId, date: existing.date });
    database.prepare(`UPDATE resource_bookings SET paymentTenders = ?, paidAt = ?, paymentRecordedAt = datetime('now'), paid = 1,
      paidVatRate = ?, updatedAt = datetime('now') WHERE id = ?`).run(JSON.stringify(check.lines), day, rate ?? null, id);
    return { ok: true };
  }

  function clearPayment(id) {
    const existing = rawById(id);
    if (!existing) return { error: 'Réservation non trouvée', status: 404 };
    if (isFrozen(existing)) return { error: FROZEN_MESSAGE, status: 409, code: 'BOOKING_INVOICED' };
    // The outside-visit spec rule 25 — money on a document is given back through REFUNDS, never untyped here.
    if (!isPaid(existing) && existing.saleRef) return { error: 'Paiement de la vente : un remboursement par l’administrateur.', status: 409, code: 'SALE_PAYMENT' };
    database.prepare(`UPDATE resource_bookings SET paymentTenders = NULL, paidAt = NULL, paymentRecordedAt = NULL, paid = 0,
      paidVatRate = NULL, invoiceMarkPending = 0, updatedAt = datetime('now') WHERE id = ?`).run(id);
    return { ok: true };
  }

  /** The frozen breakdown an invoice copies (rule 14): the stored booking, priced as stored. */
  function invoiceBasis(id) {
    const row = rawById(id);
    if (!row) return null;
    const resource = getResourceForBooking(row.resourceId);
    if (!resource) return null;
    // Rule 35 — the lines at the rate frozen with the payment; rule 36 — the stored total is what was paid.
    const breakdown = breakdownOf({
      resource, startTime: row.startTime, endTime: row.endTime, propertyId: row.propertyId, reservationId: row.reservationId,
      offeredMinutes: row.offeredMinutes, date: row.date, frozenVat: frozenVatOf(row), stored: row,
    });
    const client = row.clientId ? database.prepare('SELECT * FROM read_clients WHERE id = ?').get(row.clientId) : null;
    const text = (value) => (typeof value === 'string' ? value.trim() : (value === null || value === undefined ? '' : String(value).trim()));
    // Rule 14, outside-booking-client-record rule 20 — the invoice's address is the client record's, as a stay's.
    const address = client
      ? {
        street: [text(client.streetNumber), text(client.street)].filter(Boolean).join(' ') || text(client.address),
        postcode: text(client.postalCode),
        city: text(client.city),
      }
      : { street: '', postcode: '', city: '' };
    const person = { firstName: (client && client.firstName) || '', lastName: (client && (client.lastName || client.firstName)) || 'Client' };
    // Rule 50 — a Qonto client is reused only for the identity it was created with: this booking's own (a re-issue),
    // else, for a guest of the clients directory, the one an earlier invoice of his made.
    const countryCode = text(row.billingCountry) || 'FR';
    const clientIdentity = qontoClientIdentity({ ...person, ...address, countryCode });
    const sameIdentity = row.qontoClientId && row.qontoClientIdentity === clientIdentity ? row.qontoClientId : null;
    const knownQontoClient = !sameIdentity && row.clientId
      ? (database.prepare(`SELECT qontoClientId FROM resource_bookings WHERE clientId = ? AND qontoClientId IS NOT NULL
        AND qontoClientIdentity = ? ORDER BY id DESC LIMIT 1`).get(row.clientId, clientIdentity) || {}).qontoClientId
      : null;
    return {
      row: enrichBooking({ ...row }),
      resource,
      breakdown,
      clientIdentity,
      // Session-booking-billing-address rule 7 — the country the guest typed on the site; a booking without one is French.
      countryCode,
      who: { ...person, clientId: sameIdentity || knownQontoClient || null, ...address },
    };
  }

  function storeInvoice(id, {
    invoiceId, number, clientId, clientIdentity = null, vatRate, total, markedPaid, markPending = false,
  }) {
    database.prepare(`UPDATE resource_bookings SET qontoInvoiceId = ?, invoiceNumber = ?, qontoClientId = ?, qontoClientIdentity = ?, invoiceIssuedAt = datetime('now'),
      invoiceVatRate = ?, invoiceTotal = ?, invoiceMarkedPaid = ?, invoiceMarkPending = ?, invoiceCancelledAt = NULL, attachmentState = ?, attachmentAttempts = 0,
      attachmentLastError = NULL, attachmentTransactionId = NULL, attachmentId = NULL, invoiceAutoState = NULL, invoiceAutoError = NULL, updatedAt = datetime('now') WHERE id = ?`)
      .run(invoiceId, number, clientId, clientIdentity, vatRate, total, markedPaid ? 1 : 0, markPending ? 1 : 0, null, id);
  }

  // Rule 38 — « marquer payée » settled later by the watch job: done, or Qonto does not offer it (stays « à payer »).
  function settleInvoiceMark(id, { markedPaid }) {
    database.prepare('UPDATE resource_bookings SET invoiceMarkedPaid = ?, invoiceMarkPending = 0 WHERE id = ?').run(markedPaid ? 1 : 0, id);
  }

  function setAttachment(id, { state, transactionId = null, attachmentId = null, error = null, countAttempt = false }) {
    database.prepare(`UPDATE resource_bookings SET attachmentState = ?, attachmentTransactionId = COALESCE(?, attachmentTransactionId),
      attachmentId = COALESCE(?, attachmentId), attachmentLastError = ?, attachmentAttempts = attachmentAttempts + ? WHERE id = ?`)
      .run(state, transactionId, attachmentId, error, countAttempt ? 1 : 0, id);
  }

  // Online-sale-invoices rules 1-2 — what became of the invoice issued at payment: `{ state, error }`, or null once it is issued (or nothing is owed).
  function setAutoInvoice(id, auto) {
    database.prepare('UPDATE resource_bookings SET invoiceAutoState = ?, invoiceAutoError = ? WHERE id = ?').run(auto ? auto.state : null, auto ? auto.error || null : null, id);
  }

  // The bookings whose invoice at payment is still to make: the `pending` ones.
  // `since` (ISO day) bounds it to the sessions of the last 60 days, the window `invoicedToWatch` keeps.
  function autoInvoicesToRetry({ since = null } = {}) {
    return database.prepare(`SELECT rb.id FROM resource_bookings rb
      WHERE rb.qontoInvoiceId IS NULL AND rb.date >= COALESCE(?, date('now', '-60 days')) AND rb.invoiceAutoState = 'pending' ORDER BY rb.id`).all(since).map((r) => r.id);
  }

  // Sale-invoice-billing-address rule 13 — when the invoice reached the customer, by either mail: never sent twice.
  function setInvoiceMailed(id, at) {
    database.prepare('UPDATE resource_bookings SET invoiceMailedAt = COALESCE(invoiceMailedAt, ?) WHERE id = ?').run(at, Number(id));
  }

  function markInvoiceCancelled(id) {
    database.prepare("UPDATE resource_bookings SET invoiceCancelledAt = datetime('now'), attachmentState = NULL WHERE id = ?").run(id);
  }

  // Rules 18, A2 — the invoiced bookings the hourly job still looks after: an attachment to find, or an invoice that
  // may be cancelled in Qonto.
  function invoicedToWatch() {
    return database.prepare(`SELECT * FROM resource_bookings WHERE qontoInvoiceId IS NOT NULL AND invoiceCancelledAt IS NULL
      AND date >= date('now', '-60 days') ORDER BY id`).all().map((r) => enrich(r));
  }

  /**
   * Rules 20-21, A4 — the sales of the window, for the journal and the card batch: payments recorded since the install,
   * on their payment day, with their part on the books (total minus caisse interne). Only the money taken on the booking's own columns (`paid = 1`): a
   * payment of a sale document (`saleRef`, the outside-visit spec rules 32, 34) is the core's to list and never touches these columns, so no session is counted
   * twice — and a session paid on the booking before its document still is, once.
   */
  function standaloneSales({ from, to }) {
    const rows = database.prepare(`SELECT rb.*, c.firstName, c.lastName, r.name AS resourceName FROM resource_bookings rb
      LEFT JOIN read_clients c ON c.id = rb.clientId LEFT JOIN read_resources r ON r.id = rb.resourceId
      WHERE rb.reservationId IS NULL AND rb.paid = 1 AND rb.paymentRecordedAt IS NOT NULL AND rb.paidAt >= ? AND rb.paidAt <= ? ORDER BY rb.paidAt, rb.id`).all(from, to);
    return rows.map((row) => {
      const tenders = parseTenders(row.paymentTenders) || [];
      const totalCents = Math.round(Number(row.totalPrice || 0) * 100);
      const internalCents = tenders.filter((t) => t.internal).reduce((sum, t) => sum + Number(t.amountCents || 0), 0);
      const cardCents = tenders.filter((t) => t.method === 'card').reduce((sum, t) => sum + Number(t.amountCents || 0), 0);
      const vat = frozenVatOf(row).rate;
      return {
        key: `resource-booking:${row.id}`,
        date: row.paidAt,
        totalCents,
        booksCents: Math.max(0, totalCents - internalCents),
        cardCents,
        label: `${row.resourceName || 'Ressource'} du ${row.date.split('-').reverse().join('/')}`,
        client: { firstName: row.firstName || '', lastName: row.lastName || '' },
        vatRate: vat,
        invoiceNumber: row.qontoInvoiceId && !row.invoiceCancelledAt ? row.invoiceNumber : null,
      };
    });
  }

  return {
    vatFor,
    settleInvoiceMark,
    recordPayment,
    clearPayment,
    invoiceBasis,
    storeInvoice,
    setAttachment,
    markInvoiceCancelled,
    setAutoInvoice,
    setInvoiceMailed,
    autoInvoicesToRetry,
    invoicedToWatch,
    standaloneSales,
    rawById,
    momentOf,
    breakdownOf,
    priceBooking,
    checkBookable,
    minimumUsageMinutes,
    countConflicts,
    listPlanningEvents,
    getOccupiedSlots,
    listForResource,
    listReservationSessions,
    findById,
    createBooking,
    getResourceForBooking,
    setPeople,
    update,
    remove,
  };
}

module.exports = {
  create: createModel, enrichBooking, isFrozen, isPaid, FROZEN_MESSAGE, PAID_MESSAGE,
};
