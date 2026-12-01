/**
 * useResourceBookingForm — the state of a session fiche (specs/resources/outside-booking-fiche-page.md rules 1-3, 12, 24-29): what the operator is typing, the
 * server's preview of it (price, summary, refusals), the guard that only lets a save go out on the answer for the draft on screen, and whether the fiche differs
 * from what the server stores (`dirty`). It holds the draft and judges nothing about money: every figure is read from `fiche` (stored) or the preview (typed).
 *
 *   useResourceBookingForm({ resource, fiche, initial }) → { values, set, patch, draft, preview, gate, dirty, reset, … }
 *
 * `resource`  the normalized resource (`normalizeResource`)
 * `fiche`     `GET /resource-bookings/:id/fiche` → `fiche`, or null for a booking to create
 * `initial`   `{ date, time }` of a booking to create
 */
import {
  useCallback, useEffect, useMemo, useState,
} from 'react';
import { api, useMoneyCommit } from '../sdk';
import resourceBookingDraft from './resourceBookingDraft';
import useResourceBookingPreview from './useResourceBookingPreview';
import { localIsoDate } from './localDate';
import {
  BOOKING_STEP_MINUTES, isSlotAvailable, timeToMinutes,
} from './sessionSlots';

export const DEFAULT_PEOPLE = 2;
export const EMPTY_BILLING = { street: '', postcode: '', city: '' };

/** The resource as the form reads it, from the fiche's `resource` or a raw row of `GET /resources`. */
export function normalizeResource(raw) {
  if (!raw) return null;
  const equipment = raw.equipment || null;
  return {
    id: raw.id,
    name: raw.name,
    openTime: raw.openTime || '08:00',
    closeTime: raw.closeTime || '22:00',
    slotMinutes: Number(raw.slotMinutes ?? raw.slotDuration) || 5,
    minimumUsageMinutes: Number(raw.minimumUsageMinutes || 0),
    capacity: Number(raw.capacity ?? raw.sessionMaxPeople) > 0 ? Number(raw.capacity ?? raw.sessionMaxPeople) : 20,
    hasEquipment: Boolean(equipment || raw.equipmentArticleRef),
    equipmentLabel: equipment ? equipment.label : null,
    equipmentIncluded: equipment ? Number(equipment.included) : null,
    isHourly: Boolean(raw.isComplex) || raw.priceType === 'per_hour' || Boolean(raw.slotMinutes),
  };
}

const optionStateOf = (fiche) => Object.fromEntries((fiche ? fiche.options : []).map((o) => [o.articleRef, { quantity: Number(o.quantity) || 0, offered: Boolean(o.offered) }]));

// What a stored fiche says of the ledger's due row: its typed amount, when the operator froze it (`amountEdit.adjusted`).
const dueRowOf = (fiche) => (fiche && fiche.ledger ? fiche.ledger.rows.find((row) => row.action && row.action.kind === 'mark') || fiche.ledger.rows.find((row) => row.key === 'remaining' || row.key === 'sale') : null) || null;
const frozenCentsOf = (fiche) => {
  const row = dueRowOf(fiche);
  return row && row.amountEdit && row.amountEdit.adjusted ? row.amountCents : null;
};

export function valuesOf({ fiche, resource, initial }) {
  if (fiche) {
    const b = fiche.booking;
    const summary = fiche.summary && fiche.summary.session;
    const registered = Boolean(b.clientId);
    const fallbackName = (fiche.client && fiche.client.name) || '';
    return {
      date: b.date || '',
      startTime: b.startTime || '',
      endTime: b.endTime || '',
      notes: b.notes || '',
      offeredMinutes: Number(b.offeredMinutes || 0),
      people: Number(b.people) > 0 ? Number(b.people) : DEFAULT_PEOPLE,
      propertyId: b.propertyId ? String(b.propertyId) : '',
      billing: b.billing || EMPTY_BILLING,
      client: registered
        ? { id: b.clientId, firstName: b.firstName || fallbackName, lastName: b.lastName || '' }
        : null,
      pendingClient: null,
      clientName: registered ? '' : (b.clientName || ''),
      clientPhone: registered ? '' : (b.clientPhone || ''),
      options: optionStateOf(fiche),
      adjusted: summary && Number.isInteger(summary.adjustCents) ? summary.adjustCents / 100 : '',
      reduction: summary && summary.reductionPercent != null ? Number(summary.reductionPercent) : '',
      ledgerCents: frozenCentsOf(fiche),
    };
  }
  return {
    date: (initial && initial.date) || localIsoDate(),
    startTime: (initial && initial.time) || '',
    endTime: '',
    notes: '',
    offeredMinutes: 0,
    people: DEFAULT_PEOPLE,
    propertyId: '',
    billing: EMPTY_BILLING,
    client: null,
    pendingClient: null,
    clientName: '',
    clientPhone: '',
    options: {},
    adjusted: '',
    reduction: '',
    ledgerCents: null,
  };
}

// The comparable form of the values: only what is sent to the server, the options reduced to those switched on.
export function snapshotOf(values) {
  return JSON.stringify({
    ...values,
    options: Object.entries(values.options).filter(([, o]) => o.quantity > 0).sort(([a], [b]) => a.localeCompare(b)),
  });
}

/** The options as the preview and the sale write take them: the wanted state of the proposed options. */
export const optionsBody = (options) => Object.entries(options).map(([articleRef, o]) => ({ articleRef, quantity: o.quantity, ...(o.offered ? { offered: true } : {}) }));

export const sessionBody = (values) => ({
  ...(values.adjusted !== '' ? { adjustedCents: Math.round(Number(values.adjusted) * 100) } : {}),
  ...(values.adjusted === '' && Number(values.reduction) > 0 ? { reductionPercent: Number(values.reduction) } : {}),
});

export default function useResourceBookingForm({ resource, fiche, initial }) {
  const ownId = fiche ? fiche.booking.id : null;
  const [values, setValues] = useState(() => valuesOf({ fiche, resource, initial }));
  const [baselineValues, setBaselineValues] = useState(() => valuesOf({ fiche, resource, initial }));
  const [occupiedSlots, setOccupiedSlots] = useState([]);
  const [clients, setClients] = useState([]);
  const [properties, setProperties] = useState([]);
  // A booking still to create has no fiche to read its « Options proposées » from: the server answers them for the resource (rule 26).
  const [proposedOptions, setProposedOptions] = useState([]);

  const patch = useCallback((next) => setValues((prev) => ({ ...prev, ...next })), []);
  // A change already written elsewhere (the client's own record): the draft and the baseline take it together, so it is not an unsaved change of the booking.
  const settle = useCallback((next) => {
    setValues((prev) => ({ ...prev, ...next }));
    setBaselineValues((prev) => ({ ...prev, ...next }));
  }, []);
  const setOption = useCallback((articleRef, next) => setValues((prev) => ({
    ...prev,
    options: { ...prev.options, [articleRef]: { ...(prev.options[articleRef] || { quantity: 0, offered: false }), ...next } },
  })), []);

  // The fiche as the server now has it replaces the draft (a write answered, the page re-read).
  const reset = useCallback((nextFiche) => {
    const next = valuesOf({ fiche: nextFiche, resource, initial });
    setValues(next);
    setBaselineValues(next);
  }, [resource, initial]);

  const dirty = snapshotOf(values) !== snapshotOf(baselineValues);

  useEffect(() => {
    if (!values.date || !resource) return undefined;
    let current = true;
    api.getOccupiedSlots(resource.id, values.date)
      .then((result) => {
        if (!current) return;
        const slots = result.occupiedSlots || [];
        setOccupiedSlots(ownId ? slots.filter((slot) => Number(slot.id) !== Number(ownId)) : slots);
      })
      .catch(() => { if (current) setOccupiedSlots([]); });
    return () => { current = false; };
  }, [values.date, resource, ownId]);

  useEffect(() => { api.getProperties().then(setProperties).catch(() => {}); }, []);

  useEffect(() => {
    if (fiche || !resource) return undefined;
    let current = true;
    api.getResourceProposedOptions(resource.id)
      .then((result) => { if (current) setProposedOptions(result.options || []); })
      .catch(() => {});
    return () => { current = false; };
  }, [fiche, resource]);

  // specs/resources/resource-booking-client-picker.md rules 1-2 — the server orders the clients against the session's day; a new day asks again, and the latest answer wins.
  useEffect(() => {
    let current = true;
    setClients([]);
    api.getClientPicker(values.date)
      .then((result) => { if (current) setClients(result.options || []); })
      .catch(() => {});
    return () => { current = false; };
  }, [values.date]);

  const minimumDurationMinutes = Math.max(resource && resource.isHourly ? resource.slotMinutes : 0, resource && resource.isHourly ? resource.minimumUsageMinutes : 0, BOOKING_STEP_MINUTES);
  const durationMinutes = values.startTime && values.endTime ? timeToMinutes(values.endTime) - timeToMinutes(values.startTime) : 0;
  const isChronological = values.startTime && values.endTime ? timeToMinutes(values.endTime) > timeToMinutes(values.startTime) : true;
  const meetsMinimumDuration = values.startTime && values.endTime ? durationMinutes >= minimumDurationMinutes : true;
  const slotAvailable = !values.date || !values.startTime || !values.endTime
    ? true
    : meetsMinimumDuration && isSlotAvailable(values.startTime, values.endTime, occupiedSlots);

  // The price is the server's: the draft is what it needs to price the session, its options, the adjusted figure and the frozen amount; the answer is rendered as is
  // (specs/resources/resource-supplements-total-server-side.md rules 8-14; rules 26-29 of the fiche).
  const paidCents = fiche && fiche.summary ? fiche.summary.paidCents : 0;
  const draft = useMemo(() => {
    const base = resourceBookingDraft({
      resourceId: resource && resource.id,
      bookingId: ownId,
      date: values.date,
      startTime: values.startTime,
      endTime: values.endTime,
      propertyId: values.propertyId,
      offeredMinutes: values.offeredMinutes,
      people: resource && resource.hasEquipment ? values.people : null,
    });
    if (!base) return base;
    const typed = ownId ? sessionBody(values) : {};
    return {
      ...base,
      options: optionsBody(values.options).filter((o) => o.quantity > 0),
      ...(Object.keys(typed).length ? { session: typed } : {}),
      // The preview reads the document's total, the write reads the unpaid row's amount: what is paid goes on the preview's side only.
      ...(values.ledgerCents != null ? { ledgerAmountCents: values.ledgerCents + paidCents } : {}),
    };
  }, [resource, ownId, values, paidCents]);
  const preview = useResourceBookingPreview({ draft, enabled: Boolean(resource) });

  const refusals = preview.price && Array.isArray(preview.price.summaryRefusals) ? preview.price.summaryRefusals : [];

  const gate = useMoneyCommit({
    previews: [preview],
    questions: [
      values.date, values.startTime, values.endTime, isChronological, meetsMinimumDuration, values.client || values.pendingClient || values.clientName.trim(), slotAvailable, refusals.length === 0,
    ].map(Boolean),
  });

  return {
    values, baselineValues, patch, settle, setOption, reset, dirty, occupiedSlots, clients, properties, proposedOptions,
    draft, preview, gate, refusals,
    minimumDurationMinutes, durationMinutes, isChronological, meetsMinimumDuration, slotAvailable,
    ownId,
  };
}
