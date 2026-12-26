/**
 * Reception-scoped payload serializers (specs/sas/reception-role-checkin-only.md §3.2, §4.1).
 *
 * The `reception` role welcomes guests on-site (arrival / departure SAS) and must NEVER receive any
 * financial figure beyond the caution + complement to collect at the door — and no client contact
 * PII. Since the Dashboard and Planning fetch reservations via the shared `GET /reservations` and
 * `GET /reservations/:id` endpoints (full-finance payloads), the controllers run the payload through
 * these serializers when — and only when — the requester is reception-only.
 *
 * Whitelist, not blacklist: only the fields listed below survive, so a new financial column added
 * later can never silently leak to a reception account.
 *
 * Pure functions — unit-tested in tests/reception-view.unit.test.js.
 */

const { isWithinSasWindow, sasLockReason } = require('./sasEditWindow');
const { getNightBlocksFromTimes } = require('./occupancy');

// Operational reservation fields the reception UI (Dashboard rows, ReservationCard,
// DepartureMiniRow) needs. Money kept: cautionAmount / complementAmount / endOfStayComplement — the
// door money. Money dropped: total/deposit/balance/remainingDue/commission/tourist-tax/contribs.
// PII dropped: email / phone / address.
const RESERVATION_KEEP = [
  'id',
  'reservationNumber',
  'kind',
  'clientId',
  'firstName',
  'lastName',
  'name',
  'propertyId',
  'propertyName',
  'propertyPhoto',
  'platform',
  'startDate',
  'endDate',
  'checkInTime',
  'checkOutTime',
  'blocksPreviousNight',
  'blocksNextNight',
  'adults',
  'children',
  'teens',
  'babies',
  'babyBeds',
  // Bed config for the "Lits à préparer" column (operational housekeeping, not financial).
  'doubleBeds',
  'singleBeds',
  'notes',
  'bedLinenAlert',
  // Operational SAS fields (no money): the handover note shown at check-out and the extinguisher
  // seal state the departure SAS reopens on.
  'departureHandoverNote',
  'extinguisherSealOkAtDeparture',
  // Door money (allowed for reception). The cash/date/detail markers ride along so a committed SAS
  // can reopen pre-filled (specs/sas/reopen-completed-sas.md §2) — they describe the door collection,
  // never the stay's revenue.
  'cautionAmount',
  'cautionWaived',
  'propertyDefaultCautionAmount',
  'cautionReceived',
  'cautionReceivedDate',
  'cautionReturned',
  'cautionReturnedDate',
  'complementAmount',
  'complementPaid',
  'complementPaidCash',
  'endOfStayComplementAmount',
  'endOfStayComplementPaid',
  'endOfStayComplementPaidCash',
  'endOfStayComplementPaidDate',
  'endOfStayComplementDetail',
  // « En fin de séjour » marker: labels the complement as collected at check-out, no amount added
  // (specs/sas/defer-arrival-complement-to-checkout.md §3.2 rule 10).
  'complementDeferredToCheckout',
  // Operational status flags.
  'checkInReady',
  'checkInDone',
  'checkOutDone',
  'arrivalSasDoneAt',
  'departureSasDoneAt',
];

// Option / resource lines are shown as "title × quantity" only — stay-money prices are stripped.
// Complement lines (`inComplement = 1`) are DOOR money (spec §3.2 rule 3): their amounts survive so
// the arrival SAS can reopen its own upsell / linen lines pre-filled (specs/sas/reopen-completed-sas.md
// §5). The `offered` / `sasArrivalOrigin` flags carry no money and drive the « ✓ Offert » seeding
// (specs/sas/sas-offer-complement-lines.md §3.4 rule 13).
function receptionOptionLine(o) {
  const line = {
    id: o.id,
    optionId: o.optionId,
    customOptionId: o.customOptionId,
    title: o.title,
    description: o.description,
    quantity: o.quantity,
    // A count, not money: what the card shows as « ×N » (« Ménage ×3 », not ×1) — fixed at the
    // 2026-10-27 spec review.
    billedUnits: o.billedUnits,
    displayCount: o.displayCount,
    autoOptionType: o.autoOptionType,
    isCustom: o.isCustom,
    inComplement: o.inComplement,
    offered: o.offered,
    sasArrivalOrigin: o.sasArrivalOrigin,
  };
  if (Number(o.inComplement || 0) === 1) {
    line.unitPrice = o.unitPrice;
    line.totalPrice = o.totalPrice;
  }
  return line;
}

function receptionResourceLine(rr) {
  return {
    id: rr.id,
    resourceId: rr.resourceId,
    name: rr.name,
    quantity: rr.quantity,
    billedUnits: rr.billedUnits,
    inComplement: rr.inComplement,
    offered: rr.offered,
  };
}

function pick(source, keys) {
  const out = {};
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(source, key)) out[key] = source[key];
  }
  return out;
}

/**
 * Finance-free, PII-free view of one reservation (list row or detailed object).
 *
 * Also carries the resolved edit locks (specs/sas/reception-sas-today-only.md §3.2 rule 9) so the client
 * never does date math: `arrivalSasLock` / `departureSasLock` (null | 'done' | 'future' | 'past')
 * and the two status-toggle flags. Admin payloads never go through here, hence never carry them —
 * every consumer reads an absent field as "no lock".
 *
 * @param {object} reservation - a row from reservationsModel.list() or getByIdWithDetails().
 * @param {Date} [now] - reference instant for the day window (server clock).
 * @returns {object} the reception-safe projection.
 */
function toReceptionReservationView(reservation, now = new Date()) {
  if (!reservation) return reservation;
  const view = pick(reservation, RESERVATION_KEEP);
  // Derived from the times, never the stored columns: an iCal import never writes them (specs/planning/calendar-property-parity.md).
  Object.assign(view, getNightBlocksFromTimes(reservation.checkInTime, reservation.checkOutTime));
  if (Array.isArray(reservation.options)) {
    view.options = reservation.options.map(receptionOptionLine);
  }
  if (Array.isArray(reservation.resources)) {
    view.resources = reservation.resources.map(receptionResourceLine);
  }
  view.arrivalSasLock = sasLockReason({ stay: reservation, side: 'arrival', doneAt: reservation.arrivalSasDoneAt, now });
  view.departureSasLock = sasLockReason({ stay: reservation, side: 'departure', doneAt: reservation.departureSasDoneAt, now });
  // The toggles follow the DAY window only — a committed SAS still leaves them editable until the
  // window closes (§3.2 rule 6).
  view.checkInStatusEditable = isWithinSasWindow(reservation.startDate, now);
  view.checkOutStatusEditable = isWithinSasWindow(reservation.endDate, now);
  return view;
}

function toReceptionReservationList(reservations, now = new Date()) {
  return (reservations || []).map((r) => toReceptionReservationView(r, now));
}

// Property display fields the reception Planning needs (name + photo for the columns). Pricing,
// default caution, cleaning price, seasons, documents, etc. are all dropped.
const PROPERTY_KEEP = ['id', 'name', 'photo', 'color', 'sortOrder', 'isActive'];

/**
 * Finance-free view of one property (id + display name + photo).
 * @param {object} property - a row from propertiesModel.list().
 * @returns {object} the reception-safe projection.
 */
function toReceptionPropertyView(property) {
  if (!property) return property;
  return pick(property, PROPERTY_KEEP);
}

function toReceptionPropertyList(properties) {
  return (properties || []).map(toReceptionPropertyView);
}

// Resource-planning event fields the reception Planning needs (the operational slot: what, where,
// when, for whom). Money dropped: `paid`, `totalPrice`, `resourcePrice`. PII dropped: `clientPhone`,
// `notes`, raw `firstName`/`lastName`/`clientName` (the operator-facing `displayName` — a name the
// reception already sees on reservations — survives for the row label). Resource config
// (`slotDuration`, `openTime`, …) is dropped as noise. Whitelist, not blacklist, so a finance column
// added to the planning payload later can never silently reach a reception account
// (specs/sas/reception-role-checkin-only.md §3.2; 2026-10-08 audit AUTH-4).
const PLANNING_EVENT_KEEP = [
  'id',
  'kind',
  'reservationId',
  'resourceId',
  'resourceName',
  'propertyId',
  'propertyName',
  'date',
  'startTime',
  'endTime',
  'turnoverMinutes',
  'displayName',
  // specs/sas/outside-booking-sas.md rules 6-7, 22 — the reception opens the mini SAS from the card of a visit and reads its state (door money only: « Reste 13,00 € »).
  'external',
  'arrived',
  'noShowAt',
  'cardState',
  // Loop t2 UI2-6 — what the caller may do on the visit now (`{ noShow }`, a boolean the server judged for this caller).
  'actions',
  // specs/resources/outside-booking-fiche-page.md rules 15-16 — the state of the visit's mini SAS, resolved by the server like a stay's (`arrivalSasLock`: reception payload only).
  'arrivalSasDone',
  'arrivalSasLock',
  // Rules 39-40 — the state of the visit's departure SAS, the same way (`departureSasLock`: reception payload only).
  'departureSasDone',
  'departureSasLock',
  'departureDue',
  // Rule 35 of the campaigns spec — the card is the preparation ticket: the options to prepare and the badge of what paid them (no amount, no client detail).
  'options',
  'badges',
];

function toReceptionPlanningEvent(event) {
  if (!event) return event;
  return pick(event, PLANNING_EVENT_KEEP);
}

function toReceptionPlanningEventList(events) {
  return (events || []).map(toReceptionPlanningEvent);
}

// specs/sas/reception-role-checkin-only.md §3.5 rule 10 — the ONLY reservation fields a reception-only
// user may write through `PATCH /reservations/:id/payment`. Every financial field in the incoming
// body (deposit / balance / complement / caution / amounts) is dropped.
function toReceptionPaymentPatch(body) {
  const { checkInReady, checkInDone, checkOutDone } = body || {};
  return { checkInReady, checkInDone, checkOutDone };
}

// specs/sas/collect-stay-payment-at-check-in.md §3.6 rule 24 — the « Séjour à régler » step is admin-only:
// the acompte / solde are exactly what this role must never see. The shell keeps the shape the client
// expects (`applicable` decides whether the step exists) while carrying no amount at all.
const RECEPTION_STAY_PAYMENT = Object.freeze({ applicable: false });

function toReceptionStayPayment() {
  return { ...RECEPTION_STAY_PAYMENT };
}

/**
 * Rule 25 — fail-closed on the write side: a reception-only SAS commit never settles the stay.
 * The two fields are DROPPED, not rejected: a stale client must not lose a whole check-in over a
 * field it should not have sent. Everything else in the body rides through untouched.
 */
function toReceptionSasCommit(body) {
  // specs/payments/single-payment-at-check-in.md §3.4 — the unified mode settles the stay, so it is dropped
  // for a reception-only user exactly like `stayPaid`: silently, never rejected. A stale client must
  // not lose a whole check-in over a field it should not have sent. Dropping the mode leaves the
  // complement to settle through its own field, which reception is allowed to use.
  const {
    stayPaid, stayPaidCash, arrivalPaymentMode, arrivalPaymentSplit, forceOverpayment, ...rest
  } = body || {};
  return rest;
}

module.exports = {
  toReceptionReservationView,
  toReceptionReservationList,
  toReceptionPropertyView,
  toReceptionPropertyList,
  toReceptionPaymentPatch,
  toReceptionStayPayment,
  toReceptionSasCommit,
  toReceptionPlanningEvent,
  toReceptionPlanningEventList,
  RESERVATION_KEEP,
  PROPERTY_KEEP,
  PLANNING_EVENT_KEEP,
};
