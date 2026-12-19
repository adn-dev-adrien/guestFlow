/**
 * The `hourly-resources` HTTP handlers (specs/plugins/plugins-phase-3c-hourly-resources.md rule 10), at the
 * URLs they always had:
 *   - the external bookings: planning-events / occupied-slots / list / get / create / update / delete.
 *     All booking logic (price, slot-conflict, validation) lives in the bookings model, which returns
 *     `{ ok, id }` or `{ error, status }`; this controller just maps to HTTP;
 *   - the free slots of the arrival SAS picker;
 *   - the planning's ignition and session cards.
 */

const sdk = require('../sdk');
const { billedUnits, EXTRA_PERSON_LABEL } = require('./equipment');

const { isReceptionOnly } = sdk.coreModule('roles');
const { toReceptionPlanningEventList } = sdk.coreModule('receptionView');
const { checkPlanningRange } = sdk.coreModule('planningDateRange');
const { arrivalSasOf } = require('./arrivalSas');
const { departureSasOf } = require('./departureSas');
const { draftSummary } = require('./draftSummary');
const { propertyOf, keepProperty } = require('./planningPropertyFilter');

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isIsoDate = (value) => typeof value === 'string' && ISO_DATE_RE.test(value);
// Only a number or its digits: Number([1]) is 1, Number({toString:1}) throws.
const wholeNumber = (value) => (typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN);

function createController({
  bookings: model, calendarItems = null, scheduling, planningCards, reservations, invoicing, invoiceMail = null, equipment = null, cancellation = null, now = () => new Date(),
}) {
  // Rule 2 — whether an invoice can be made now: the server's answer, never guessed by the screen.
  const invoiceReady = () => sdk.coreModule('invoiceIssuers').ready();
  // Loop t1 UI-9 (outside-visit rule 27) — « Client absent » is offered when the server would take it: an administrator, a visit with no stay, from its day on,
  // not arrived nor already absent. The screen reads `actions.noShow` and compares no date with the browser's clock.
  const dayLock = (booking) => sdk.coreModule('sasEditWindow').sasLockReason({ stay: { startDate: booking.date, endDate: booking.date }, side: 'arrival', doneAt: null, now: now() });
  const noShowOffered = (booking, req) => Boolean(req) && !isReceptionOnly(req.user) && !booking.reservationId && !booking.arrived && !booking.noShowAt
    && dayLock(booking) !== 'future';
  // Every booking payload carries its `actions` (the screens read them and re-read nothing) and the state of its mini SAS: `arrivalSasDone`, plus `arrivalSasLock` for the
  // reception (specs/resources/outside-booking-fiche-page.md rules 15-16 — they replace `actions.arrive`), and of its departure SAS: `departureSasDone`, `departureDue`, `departureSasLock` (rules 39-40).
  const actionsOf = (booking, req) => ({ noShow: noShowOffered(booking, req) });
  const sasOf = (booking, req) => (booking.external
    ? { ...arrivalSasOf(booking, Boolean(req) && isReceptionOnly(req.user), now()), ...departureSasOf(booking, Boolean(req) && isReceptionOnly(req.user), now()) }
    : {});
  const withActions = (booking, req) => (booking && booking.kind === 'booking' ? { ...booking, actions: actionsOf(booking, req), ...sasOf(booking, req) } : booking);
  // Rule 10 of specs/emails/stay-confirmation-calendar-invitation.md — the delete confirmation shows its « Prévenir le client par email » box only when the server offers the notice.
  const cancellationMailOf = (booking) => {
    const notice = cancellation && booking.kind === 'booking' ? cancellation(Number(booking.id)) : null;
    return { offered: Boolean(notice), to: notice ? notice.to : '' };
  };
  const withReady = (booking, req = null) => (booking ? {
    ...(invoicing ? invoicing().decorate(booking) : booking), invoiceReady: invoiceReady(), actions: actionsOf(booking, req), ...sasOf(booking, req), cancellationMail: cancellationMailOf(booking),
  } : booking);
  const fail = (res, result) => res.status(result.status).json({ error: result.error, ...(result.code ? { code: result.code } : {}), ...(result.field ? { field: result.field } : {}) });

  function planningEvents(req, res) {
    const { from, to } = req.query;
    if (!from || !to) return res.status(400).json({ error: 'from and to required' });
    // Bound the span before touching the DB (DATA-1): reception can reach this endpoint, and an
    // unbounded range is a query-amplification DoS.
    const rangeError = checkPlanningRange(from, to);
    if (rangeError) return res.status(rangeError.status).json({ error: rangeError.error, message: rangeError.message });

    const events = keepProperty(model().listPlanningEvents(from, to), propertyOf(req)).map((event) => ({ ...event, actions: actionsOf(event, req), ...sasOf(event, req) }));
    // Reception must never receive the finance (price/paid) or PII (phone/notes/raw names) that the
    // full planning payload carries — project through the whitelist (AUTH-4). Admin keeps everything.
    if (isReceptionOnly(req.user)) return res.json(toReceptionPlanningEventList(events));
    return res.json(events);
  }

  // specs/planning/calendar-bath-sessions.md rules 2, 5, 10 — the hourly-resource sessions of the all-logements calendar, server-shaped.
  // `/passages` is the administrator's: the reception reads an outside booking's hours and name, with no door to its fiche.
  function calendarItems_(req, res) {
    const { from, to } = req.query;
    if (!from || !to) return res.status(400).json({ error: 'from and to required' });
    const rangeError = checkPlanningRange(from, to);
    if (rangeError) return res.status(rangeError.status).json({ error: rangeError.error, message: rangeError.message });
    const reception = isReceptionOnly(req.user);
    const items = calendarItems().list({ from, to })
      .map((item) => (reception && item.path.startsWith('/passages/') ? { ...item, path: null } : item));
    return res.json({ items });
  }

  function occupiedSlots(req, res) {
    const { resourceId, date } = req.query;
    if (!resourceId || !date) return res.status(400).json({ error: 'resourceId and date required' });
    return res.json({ occupiedSlots: model().getOccupiedSlots(resourceId, date) });
  }

  function list(req, res) {
    const { resourceId, date, weekStart } = req.query;
    if (!resourceId) return res.status(400).json({ error: 'resourceId required' });
    if (!date && !weekStart) return res.status(400).json({ error: 'date or weekStart required' });
    return res.json(model().listForResource({ resourceId, date, weekStart }).map((row) => withActions(row, req)));
  }

  function getOne(req, res) {
    const booking = model().findById(req.params.id);
    if (!booking) return res.status(404).json({ error: 'Non trouvée' });
    return res.json(withReady(booking, req));
  }

  // Rules 2, 5 — the equipment per person of the resource a booking draft names: null when it has none (every rule below is then inert).
  const equipmentOf = (body) => {
    const resource = equipment && body && body.resourceId ? model().getResourceForBooking(Number(body.resourceId)) : null;
    return resource ? equipment().of(resource) : null;
  };

  function create(req, res) {
    const body = req.body || {};
    // Rule 5 — the people are mandatory for a booking with no stay whose resource has an equipment per person.
    if (!body.reservationId && equipmentOf(body) && (body.people === undefined || body.people === null || body.people === '')) {
      return res.status(400).json({ error: 'Nombre de personnes à préciser.', code: 'PEOPLE_REQUIRED', field: 'people' });
    }
    const result = model().createBooking(req.body);
    if (result.error) return fail(res, result);
    return res.json({ id: result.id, totalPrice: result.totalPrice, warning: result.warning });
  }

  /**
   * POST /api/resource-bookings/preview — the price of a booking draft, written nowhere
   * (specs/resources/resource-supplements-total-server-side.md rules 4-7). Admin only: it carries money. With `payment`, `invoiceable` too (loop t2 B2-7).
   */
  function equipmentOwedBy(body) {
    const found = equipmentOf(body);
    if (!found || body.reservationId) return null;
    const people = Number(body.people);
    const units = Number.isInteger(people) && people > 0 ? billedUnits({ customer: 'external', people, included: found.included }) : 0;
    const priced = units > 0 ? equipment().line(model().getResourceForBooking(Number(body.resourceId)), units, null, EXTRA_PERSON_LABEL) : null;
    return {
      label: EXTRA_PERSON_LABEL, included: found.included, units, cents: priced && priced.line ? priced.line.totalCents : 0,
    };
  }

  function summaryOfDraft(body, priced, owed) {
    const resource = body.resourceId ? model().getResourceForBooking(Number(body.resourceId)) : null;
    if (!resource || body.reservationId) return null;
    const equipmentLine = owed && owed.units > 0 ? equipment().line(resource, owed.units, 'hourly-slot:draft:equipment', EXTRA_PERSON_LABEL).line || null : null;
    // The gross is the slot's own price: a booking already sold on a document answers its document's figure unless asked fresh.
    const gross = body.bookingId ? model().priceBooking(body, { fresh: true }) : priced;
    if (gross.error) return null;
    return draftSummary({
      body, priced: gross, resource, equipmentLine, moment: body.bookingId ? model().momentOf(Number(body.bookingId)) : null,
    });
  }

  function preview(req, res) {
    const body = req.body || {};
    const result = model().priceBooking(body);
    if (result.error) return res.status(result.status).json({ error: result.error });
    // Loop t2 B2-7 (outside-visit rule 54) — with the payment typed for « Payé maintenant », whether the save could make the invoice: the server's answer.
    const payment = body.payment && typeof body.payment === 'object' && !Array.isArray(body.payment) ? body.payment : null;
    const invoiceable = payment && invoicing
      ? invoicing().draftInvoiceability({ id: body.bookingId ? Number(body.bookingId) : null, totalPrice: result.total, payment }) : undefined;
    // Rules 8, 23 — the preview re-quotes the equipment of the people typed: the client shows it, never computes it.
    const owed = equipmentOwedBy(body);
    // specs/resources/outside-booking-fiche-page.md rules 26-29 — the same summary figures as the fiche, for a draft: the options typed, the adjusted price, the frozen amount.
    const summary = summaryOfDraft(body, result, owed);
    return res.json({
      ...result,
      invoiceReady: invoiceReady(),
      ...(owed ? { equipment: owed } : {}),
      ...(invoiceable ? { invoiceable } : {}),
      ...(summary && summary.summary ? { summary: summary.summary } : {}),
      ...(summary && summary.refusals && summary.refusals.length ? { summaryRefusals: summary.refusals } : {}),
    });
  }

  function update(req, res) {
    // The session fiche is the one writer that sends the client with the rest: its save is the one that demands his e-mail (rule 3).
    const result = model().update(req.params.id, req.body, { ficheSave: Object.prototype.hasOwnProperty.call(req.body || {}, 'clientId') });
    if (result.error) return fail(res, result);
    return res.json({ ok: true, totalPrice: result.totalPrice, warning: result.warning });
  }

  // Rule 26 — PATCH /:id/people `{ people }`: the party of a session, corrected on its fiche.
  function setPeople(req, res) {
    const result = model().setPeople(req.params.id, (req.body || {}).people, { actor: (req.user && (req.user.email || req.user.username || req.user.id)) || null });
    if (result.error) return fail(res, result);
    return res.json({ ok: true, people: result.people });
  }

  // Rule 19 — GET /api/resources/:id/equipment-price?count=N: the line a hosted session's count would add to the stay, as the engine prices it.
  function equipmentPrice(req, res) {
    const resource = model().getResourceForBooking(Number(req.params.id));
    const found = resource && equipment ? equipment().of(resource) : null;
    if (!found) return res.status(404).json({ error: 'Pas d’équipement par personne sur cette ressource.' });
    const count = Number(req.query.count);
    const max = equipment().maxPeopleOf(resource);
    if (!Number.isInteger(count) || count < 0 || count > max) return res.status(400).json({ error: `Nombre d’équipements : de 0 à ${max}.`, code: 'EQUIPMENT_INVALID' });
    if (count === 0) return res.json({ label: found.label, count, unitCents: 0, totalCents: 0, text: '' });
    // specs/linen/bathrobe-stay-option.md rule 2 — the stay's property, when the caller names it, reads the same figure the fiche will bill.
    const propertyId = Number(req.query.propertyId);
    const priced = equipment().line(resource, count, null, null, propertyId > 0 ? propertyId : null);
    if (!priced.line) return res.status(409).json({ error: priced.refusal.message, code: priced.refusal.code });
    const { frenchEuros } = sdk.coreModule('money');
    const { unitCents, totalCents } = priced.line;
    return res.json({
      label: found.label, count, unitCents, totalCents, text: `${count} × ${frenchEuros(unitCents / 100)} = ${frenchEuros(totalCents / 100)}`,
    });
  }

  // Rules 10-11 of specs/emails/stay-confirmation-calendar-invitation.md — `{ notifyClient }`: the notice leaves only on the operator's tick, after the deletion, whose facts were read before it.
  // A failed or disabled notice never undoes the deletion; it is told to the operator.
  async function remove(req, res) {
    const wanted = Boolean(req.body && req.body.notifyClient === true);
    const notice = wanted && cancellation ? cancellation(Number(req.params.id)) : null;
    const result = model().remove(req.params.id);
    if (result.error) return fail(res, result);
    if (!notice) return res.json({ ok: true, mail: { sent: false } });
    try {
      const done = await notice.send();
      if (done && done.skipped === 'disabled') return res.json({ ok: true, mail: { sent: false, warning: 'Séance supprimée, mais le modèle « Annulation de séance » est désactivé : le mail n’est pas parti.' } });
      return res.json({ ok: true, mail: { sent: true } });
    } catch {
      return res.json({ ok: true, mail: { sent: false, warning: 'Séance supprimée, mais l’e-mail n’est pas parti.' } });
    }
  }

  // specs/resources/resource-booking-pricing-and-invoicing.md rules 11-12 — POST/DELETE /:id/payment.
  function recordPayment(req, res) {
    const body = req.body || {};
    const result = model().recordPayment(req.params.id, { tenders: body.tenders, paidAt: body.paidAt });
    if (result.error) return fail(res, result);
    return res.json(withReady(model().findById(req.params.id), req));
  }

  function clearPayment(req, res) {
    const result = model().clearPayment(req.params.id);
    if (result.error) return fail(res, result);
    return res.json(withReady(model().findById(req.params.id), req));
  }

  // Rules 13-16 — POST /:id/invoice: the address is the client record's (specs/resources/outside-booking-client-record.md rule 20).
  async function issueInvoice(req, res) {
    const result = await invoicing().issue(req.params.id);
    if (result.error) return fail(res, result);
    return res.json(withReady(model().findById(req.params.id), req));
  }

  // Rules 18-19 — POST /:id/invoice/attach `{ transactionId? }`.
  async function attachInvoice(req, res) {
    const body = req.body || {};
    const transactionId = typeof body.transactionId === 'string' && body.transactionId.trim() ? body.transactionId.trim() : null;
    const result = await invoicing().attach(req.params.id, { transactionId });
    if (result.error) return fail(res, result);
    return res.json(withReady(model().findById(req.params.id), req));
  }

  // Rules 24-25 (online-sale-invoices) — Qonto's PDF of the invoice, streamed and never stored; where the operator opens it in Qonto.
  async function invoicePdf(req, res) {
    const result = await invoicing().invoicePdf(req.params.id);
    if (result.error) return fail(res, result);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${result.fileName}"`, 'Cache-Control': 'private, no-store' });
    return res.send(Buffer.from(result.bytes));
  }

  // Rules 26-28 — the invoice by e-mail, from GuestFlow: the dialog's preview, then the send.
  async function previewInvoiceMail(req, res) {
    const { status, body } = await invoiceMail().preview(req.params.id, req.body || {});
    return res.status(status).json(body);
  }

  async function sendInvoiceMail(req, res) {
    const { status, body } = await invoiceMail().send(req.params.id, req.body || {});
    return res.status(status).json(body);
  }

  async function invoiceAppUrl(req, res) {
    const result = await invoicing().invoiceAppUrl(req.params.id);
    if (result.error) return fail(res, result);
    return res.json({ url: result.url });
  }

  /**
   * Bookable slots of one resource over a reservation's stay, for the arrival SAS picker
   * (specs/resources/hourly-resource-quantity-and-sas-scheduling.md §3.4 rules 21, 25). Every slot comes back
   * already classified — the client renders states, it never derives them.
   *
   * `pending` carries the blocks on the picker: not persisted yet, but they occupy their slot and
   * keep the resource warm for the next one.
   */
  function freeSlots(req, res) {
    // A repeated key arrives as a list: only one id is an id.
    const reservationId = typeof req.query.reservationId === 'string' ? req.query.reservationId : null;
    const reservation = reservationId && reservations.getByIdWithDetails(reservationId);
    if (!reservation) return res.status(404).json({ error: 'RESERVATION_NOT_FOUND', message: 'Réservation introuvable.' });

    let pending = [];
    if (req.query.pending) {
      try {
        const parsed = JSON.parse(req.query.pending);
        pending = Array.isArray(parsed) ? parsed : [];
      } catch { return res.status(400).json({ error: 'pending invalide' }); }
    }

    const payload = scheduling().getFreeSlots({ reservation, resourceId: req.params.id, pending });
    if (!payload) return res.status(404).json({ error: 'RESOURCE_NOT_SOLD_ON_RESERVATION' });
    return res.json(payload);
  }

  /**
   * GET /api/planning/resource-cards?from=YYYY-MM-DD&to=YYYY-MM-DD[&propertyId=N] — `propertyId` drops the cards of another property
   * Resource-driven planning cards (specs/resources/resource-hourly-scheduling.md §3.4): one card per session.
   */
  function resourceCards(req, res) {
    const from = (req.query && req.query.from) || '';
    const to = (req.query && req.query.to) || '';
    if (!isIsoDate(from) || !isIsoDate(to) || from > to) {
      return res.status(400).json({ error: 'INVALID_DATE_RANGE', message: 'Période invalide.' });
    }
    const propertyId = propertyOf(req);
    const byDate = planningCards().cardsInRange({ from, to });
    const resourceCardsByDate = {};
    Object.entries(byDate).forEach(([date, day]) => {
      const items = keepProperty(day.items, propertyId);
      if (items.length) resourceCardsByDate[date] = { ...day, items };
    });
    return res.json({ resourceCardsByDate });
  }

  // An outside booking's « démarrer » task (specs/resources/resource-ignition-task.md rule 8): addressed by the booking itself.
  function setBookingIgnitionDone(body, res) {
    const bookingId = wholeNumber(body.bookingId);
    if (!Number.isInteger(bookingId) || bookingId <= 0 || body.kind !== 'ignition'
      || (body.done !== undefined && ![true, false, 1, 0].includes(body.done))) {
      return res.status(400).json({ error: 'INVALID_PAYLOAD', message: 'Données invalides.' });
    }
    const result = planningCards().setBookingIgnitionDone({ bookingId, done: Boolean(body.done) });
    if (result.error) return res.status(result.error === 'NOT_FOUND' ? 404 : 400).json({ error: result.error });
    return res.json(result);
  }

  /**
   * POST /api/planning/resource-cards/done
   * Body: { reservationId, resourceId, date, start, done, kind? } or { bookingId, done, kind: 'ignition' } — toggles one session's « préparé »
   * flag, or its « démarrer » one with `kind: 'ignition'` (specs/resources/resource-ignition-task.md §3 rule 6).
   */
  function setResourceCardDone(req, res) {
    const body = req.body || {};
    if (body.bookingId != null) return setBookingIgnitionDone(body, res);
    const reservationId = wholeNumber(body.reservationId);
    const resourceId = wholeNumber(body.resourceId);
    const date = typeof body.date === 'string' ? body.date : '';
    const { start = '' } = body;
    // A tick reads as INVALID_PAYMENT_FLAG does: `Boolean("false")` ticked the card.
    if (!Number.isInteger(reservationId) || reservationId <= 0
      || !Number.isInteger(resourceId) || resourceId <= 0
      || (body.lineId != null && !(Number.isInteger(wholeNumber(body.lineId)) && wholeNumber(body.lineId) > 0))
      || !isIsoDate(date)
      || (start !== null && typeof start !== 'string')
      || (body.done !== undefined && ![true, false, 1, 0].includes(body.done))) {
      return res.status(400).json({ error: 'INVALID_PAYLOAD', message: 'Données invalides.' });
    }
    const result = planningCards().setSessionDone({
      reservationId, resourceId, lineId: body.lineId == null ? undefined : wholeNumber(body.lineId), date, start: start || '', done: Boolean(body.done),
      kind: body.kind === 'ignition' ? 'ignition' : 'session',
    });
    if (result && result.error) {
      const status = result.error === 'NOT_FOUND' || result.error === 'SESSION_NOT_FOUND' ? 404 : 400;
      return res.status(status).json({ error: result.error });
    }
    return res.json(result);
  }

  return {
    planningEvents, calendarItems: calendarItems_, occupiedSlots, list, getOne, create, preview, update, setPeople, equipmentPrice, remove,
    recordPayment, clearPayment, issueInvoice, attachInvoice, invoicePdf, invoiceAppUrl, previewInvoiceMail, sendInvoiceMail,
    freeSlots, resourceCards, setResourceCardDone,
    // The booking as every route answers it (`invoiceReady`, `actions`), for the visit routes that answer a booking too.
    bookingPayload: withReady,
  };
}

module.exports = { createController };
