import React, { useState, useEffect, useMemo } from 'react';
import {
  Dialog, DialogTitle, DialogContent,
  Button, Box, Alert, TextField, FormControl, InputLabel, Select, MenuItem,
  FormControlLabel, Typography, Divider, Switch, LinearProgress, ToggleButton, ToggleButtonGroup, useMediaQuery, useTheme,
} from '@mui/material';
import MiniDayPlanner from './MiniDayPlanner';
import { api, formatCurrency, ConfirmDialog, ClientPickerField, ErrorAlert, FocusKeeper, MoneyActions, QuantityField, useMoneyCommit } from '../sdk';
import resourceBookingDraft from './resourceBookingDraft';
import useResourceBookingPreview from './useResourceBookingPreview';
import { localIsoDate } from './localDate';
import ResourceBookingSummary from './ResourceBookingSummary';
import OfferedTimeField from './OfferedTimeField';
import BookingPaymentFields, { paymentBody, paymentForDue, hasCard } from './BookingPaymentFields';
import BookingInvoiceBlock from './BookingInvoiceBlock';

const INVOICE_PREVIEW_FAILED = 'Facture non vérifiée pour ce paiement.';

const DEFAULT_PEOPLE = 2;
const EMPTY_BILLING = { street: '', postcode: '', city: '' };
const dayMonth = (iso) => (iso ? iso.split('-').reverse().slice(0, 2).join('/') : '');

function timeToMinutes(t) {
  const [h, m] = (t || '00:00').split(':').map(Number);
  return h * 60 + (m || 0);
}

function minutesToTime(mins) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function formatDuration(minutes) {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h}h` : `${h}h${String(m).padStart(2, '0')}`;
}

// Check if a time slot range overlaps with any occupied slots (including turnover)
function isSlotAvailable(slotStart, slotEnd, occupiedSlots) {
  return !occupiedSlots.some(occupied => {
    const occupiedStart = timeToMinutes(occupied.startTime);
    const occupiedEnd = timeToMinutes(occupied.endTime) + (occupied.turnover || 0);
    const newStart = timeToMinutes(slotStart);
    const newEnd = timeToMinutes(slotEnd);
    const newEndWithTurnover = newEnd + (occupied.turnover || 0);
    return newStart < occupiedEnd && newEndWithTurnover > occupiedStart;
  });
}

const BOOKING_STEP_MINUTES = 5;

export default function ResourceBookingDialog({
  open,
  resource,
  initialDate,
  initialTime,
  booking: bookingProp,
  onClose,
  onSave,
  onDelete,
  onArrival,
  onCommitted = () => {},
}) {
  // The booking as last answered by the server: a payment taken back or an invoice made here updates it in place,
  // without resetting what is being typed (specs/resources/resource-booking-pricing-and-invoicing.md rule 44).
  const [stored, setStored] = useState(bookingProp);
  // A booking created by this dialog whose payment step was refused: the next click edits it, never creates it again.
  const [createdId, setCreatedId] = useState(null);
  const booking = stored;
  // The booking this dialog edits: the one it opened on, or the one it created (rule 44) — previewed and excluded as itself.
  const ownId = booking?.id || createdId;
  const slotDuration = resource?.slotDuration || 5;
  const turnoverMinutes = Number(resource?.turnoverMinutes || 0);
  const minimumUsageMinutes = Number(resource?.minimumUsageMinutes || 0);
  const isHourlyResource = Boolean(resource?.isComplex) || resource?.priceType === 'per_hour';
  const openTime = resource?.openTime || '08:00';
  const closeTime = resource?.closeTime || '22:00';
  const minimumDurationMinutes = Math.max(
    isHourlyResource ? slotDuration : 0,
    isHourlyResource ? minimumUsageMinutes : 0,
    BOOKING_STEP_MINUTES,
  );

  // Full screen on a phone, like every dialog (specs/design-system/ds-components.md rule 22).
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down('sm'));
  const [date, setDate] = useState('');
  const [selectedStart, setSelectedStart] = useState('');
  const [selectedEnd, setSelectedEnd] = useState('');
  const [externalMode, setExternalMode] = useState(true);
  const [clientName, setClientName] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [clients, setClients] = useState([]);
  const [selectedClient, setSelectedClient] = useState(null);
  const [propertyId, setPropertyId] = useState('');
  const [properties, setProperties] = useState([]);
  const [notes, setNotes] = useState('');
  const [offeredMinutes, setOfferedMinutes] = useState(0);
  // Rule 23 of specs/resources/per-person-equipment.md — the party of an outside booking whose resource has an equipment per person: mandatory, 2 by default.
  const [people, setPeople] = useState(DEFAULT_PEOPLE);
  // Rule 11 (Q9) — paying is a moment of its own: « À l'arrivée » by default.
  const [payWhen, setPayWhen] = useState('arrival');
  const [payment, setPayment] = useState(null);
  const [invoiceChecked, setInvoiceChecked] = useState(false);
  const [billing, setBilling] = useState(EMPTY_BILLING);
  const [invoiceOutcome, setInvoiceOutcome] = useState(null);
  const [saving, setSaving] = useState(false);
  const [savedWarning, setSavedWarning] = useState(null);
  const [occupiedSlots, setOccupiedSlots] = useState([]);
  const [paymentError, setPaymentError] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [confirming, setConfirming] = useState(null);

  const openMinutes = timeToMinutes(openTime);
  const closeMinutes = timeToMinutes(closeTime);

  const timeOptions = useMemo(() => {
    const options = [];
    for (let m = openMinutes; m <= closeMinutes; m += BOOKING_STEP_MINUTES) {
      options.push(minutesToTime(m));
    }
    return options;
  }, [openMinutes, closeMinutes]);

  const endTimeOptions = useMemo(() => {
    if (!selectedStart) return [];
    const selectedStartMinutes = timeToMinutes(selectedStart);
    return timeOptions.filter((time) => timeToMinutes(time) >= selectedStartMinutes);
  }, [selectedStart, timeOptions]);

  // Derived
  const startTime = selectedStart;
  const endTime = selectedEnd;
  const durationMinutes = selectedStart && selectedEnd
    ? timeToMinutes(selectedEnd) - timeToMinutes(selectedStart)
    : 0;
  const isChronological = selectedStart && selectedEnd
    ? timeToMinutes(selectedEnd) > timeToMinutes(selectedStart)
    : true;
  const meetsMinimumDuration = selectedStart && selectedEnd
    ? durationMinutes >= minimumDurationMinutes
    : true;

  function isStartOptionDisabled(time) {
    const mins = timeToMinutes(time);
    if (selectedEnd && mins >= timeToMinutes(selectedEnd)) return true;
    if (selectedEnd) return !isSlotAvailable(time, selectedEnd, occupiedSlots);
    const candidateEnd = minutesToTime(Math.min(closeMinutes, mins + minimumDurationMinutes));
    if ((mins + minimumDurationMinutes) > closeMinutes) return true;
    return !isSlotAvailable(time, candidateEnd, occupiedSlots);
  }

  function isEndOptionDisabled(time) {
    const mins = timeToMinutes(time);
    if (selectedStart && mins <= timeToMinutes(selectedStart)) return true;
    if (selectedStart && (mins - timeToMinutes(selectedStart)) < minimumDurationMinutes) return true;
    if (selectedStart) return !isSlotAvailable(selectedStart, time, occupiedSlots);
    return occupiedSlots.some((occupied) => {
      const occupiedStart = timeToMinutes(occupied.startTime);
      const occupiedEnd = timeToMinutes(occupied.endTime) + (occupied.turnover || 0);
      return mins > occupiedStart && mins < occupiedEnd;
    });
  }

  // The price is the server's: the draft below is all the dialog sends, and the answer is rendered as is
  // (specs/resources/resource-supplements-total-server-side.md rules 8-14).
  const hasEquipment = Boolean(resource?.equipmentArticleRef);
  const maxPeople = Number(resource?.sessionMaxPeople) > 0 ? Number(resource.sessionMaxPeople) : 20;
  const draft = useMemo(() => resourceBookingDraft({
    resourceId: resource?.id, bookingId: ownId, date, startTime: selectedStart, endTime: selectedEnd, propertyId, offeredMinutes, people: hasEquipment ? people : null,
  }), [resource?.id, ownId, date, selectedStart, selectedEnd, propertyId, offeredMinutes, hasEquipment, people]);
  const preview = useResourceBookingPreview({ draft, enabled: open });
  const price = preview.price;

  // Check if current selection has conflicts
  const slotAvailable = useMemo(() => {
    if (!date || !selectedStart || !selectedEnd) return true;
    return meetsMinimumDuration && isSlotAvailable(selectedStart, selectedEnd, occupiedSlots);
  }, [date, selectedStart, selectedEnd, occupiedSlots, meetsMinimumDuration]);

  // Load occupied slots when date changes
  useEffect(() => {
    if (!open || !date || !resource?.id) return;
    let current = true;
    api.getOccupiedSlots(resource.id, date)
      .then((result) => {
        if (!current) return;
        const slots = result.occupiedSlots || [];
        setOccupiedSlots(ownId ? slots.filter((slot) => Number(slot.id) !== Number(ownId)) : slots);
      })
      .catch(() => { if (current) setOccupiedSlots([]); });
    return () => { current = false; };
  }, [open, date, resource?.id, ownId]);

  useEffect(() => {
    if (open) api.getProperties().then(setProperties).catch(() => {});
  }, [open]);

  // specs/resources/resource-booking-client-picker.md rules 1-2 — the server orders the clients against the
  // session's day (today when the field is empty); a new day asks again, the previous day's groups are
  // not shown meanwhile, and the latest answer wins.
  useEffect(() => {
    if (!open) return;
    let current = true;
    setClients([]);
    api.getClientPicker(date)
      .then((result) => { if (current) setClients(result.options || []); })
      .catch(() => {});
    return () => { current = false; };
  }, [open, date]);

  useEffect(() => {
    if (!open) return;
    setStored(bookingProp);
    setCreatedId(null);
    setPaymentError(null);
    setActionError(null);
    setConfirming(null);
    setSavedWarning(null);
    const booking = bookingProp;
    if (booking) {
      setDate(booking.date || '');
      setSelectedStart(booking.startTime || '');
      setSelectedEnd(booking.endTime || '');
      setNotes(booking.notes || '');
      setOfferedMinutes(Number(booking.offeredMinutes || 0));
      setPeople(Number(booking.people) > 0 ? Number(booking.people) : DEFAULT_PEOPLE);
      setBilling(booking.billing || EMPTY_BILLING);
      setPropertyId(booking.propertyId ? String(booking.propertyId) : '');
      if (booking.clientId) {
        setExternalMode(false);
        setSelectedClient({ id: booking.clientId, firstName: booking.firstName || '', lastName: booking.lastName || '' });
      } else {
        setExternalMode(true);
        setClientName(booking.clientName || '');
        setClientPhone(booking.clientPhone || '');
        setSelectedClient(null);
      }
    } else {
      setDate(initialDate || localIsoDate());
      setSelectedStart('');
      setSelectedEnd('');
      setNotes('');
      setOfferedMinutes(0);
      setPeople(DEFAULT_PEOPLE);
      setBilling(EMPTY_BILLING);
      setPropertyId('');
      setExternalMode(true);
      setClientName('');
      setClientPhone('');
      setSelectedClient(null);
    }
    setPayWhen('arrival');
    setPayment(null);
    setInvoiceChecked(false);
    setInvoiceOutcome(null);
  }, [bookingProp, initialDate, open]); // eslint-disable-line

  // Handle MiniDayPlanner time selection
  const handleTimeSelect = (time, type) => {
    if (type === 'start') {
      setSelectedStart(time);
      setSelectedEnd(''); // Reset end when changing start
      setOfferedMinutes(0);
    } else if (type === 'end') {
      setSelectedEnd(time);
    }
  };

  // Booking, then — when paid now — the payment and the invoice, each the server's own step: a refused invoice keeps the
  // booking and its payment (rule 25), and says why where the invoice is. A refused payment keeps the booking and says
  // why where the payment is; the next click edits that booking (rule 44). The planning reloads after the last step.
  async function handleSave() {
    if (invoiceOutcome) {
      setSaving(true);
      try {
        setStored(await api.issueResourceBookingInvoice(invoiceOutcome.id, externalMode ? { billing } : {}));
        onCommitted();
        onClose();
      } catch (err) {
        setInvoiceOutcome({ code: err.code || null, message: err.message, id: invoiceOutcome.id });
      } finally {
        setSaving(false);
      }
      return;
    }
    if (!slotAvailable || !selectedStart || !selectedEnd || !isChronological || !meetsMinimumDuration) return; // Block save if invalid
    if (!gate.ready || !gate.live()) return; // loop t26 — only a price and lines that answer the draft on screen
    setSaving(true);
    setPaymentError(null);
    let wrote = false;
    try {
      const data = {
        date,
        startTime,
        endTime,
        notes,
        offeredMinutes,
        ...(hasEquipment ? { people } : {}),
        propertyId: propertyId || null,
        displayedTotal: price ? price.total : undefined,
        ...(externalMode ? { billing } : {}),
        ...(externalMode
          ? { clientId: null, clientName: clientName.trim() || null, clientPhone: clientPhone.trim() || null }
          : { clientId: selectedClient?.id || null, clientName: null, clientPhone: null }),
      };
      const saved = await onSave(data, ownId);
      if (!saved) return;
      wrote = true;
      const id = ownId || saved.id;
      if (!ownId && id) setCreatedId(id);
      if (payNow && id) {
        try {
          await api.recordResourceBookingPayment(id, paymentBody(paymentNow));
        } catch (err) {
          setPaymentError(err.message || "Paiement non enregistré.");
          return;
        }
        if (wantsInvoice) {
          try {
            await api.issueResourceBookingInvoice(id, externalMode ? { billing } : {});
          } catch (err) {
            setInvoiceOutcome({ code: err.code || null, message: err.message, id });
            return;
          }
        }
      }
      if (saved.warning) setSavedWarning(saved.warning);
      else onClose();
    } finally {
      if (wrote) onCommitted();
      setSaving(false);
    }
  }

  // Rule 44 — the actions on a stored booking: take the payment back, make or join the invoice. Each answer is the
  // booking as the server now has it; a refusal is shown where the action is.
  async function act(run) {
    setSaving(true);
    setActionError(null);
    try {
      const next = await run();
      if (next && next.id) setStored({ ...booking, ...next });
      onCommitted();
    } catch (err) {
      setActionError(err.message || 'Action impossible.');
    } finally {
      setSaving(false);
    }
  }
  const takeBackPayment = () => act(() => api.clearResourceBookingPayment(booking.id));
  // specs/sas/outside-booking-sas.md rule 27 — « Client absent »: the visit closes without arrival; the server judges the day and the role, and answers the
  // booking with its `actions` (loop t2 UI2-6).
  const markNoShow = () => act(() => api.markResourceNoShow(booking.id).then((out) => out && out.booking));
  const issueLater = () => act(() => api.issueResourceBookingInvoice(booking.id, booking.external && !booking.clientId ? { billing } : {}));
  const attachInvoice = () => act(() => api.attachResourceBookingInvoice(booking.id));
  const pickTransaction = (transactionId) => act(() => api.attachResourceBookingInvoice(booking.id, { transactionId }));

  const editable = !booking?.frozen;
  const payNow = payWhen === 'now' && !booking?.paid && Boolean(price && price.total > 0);
  const dueCents = booking?.visit ? booking.visit.remainingCents : Math.round(Number(price?.total || 0) * 100);
  const paymentForScreen = paymentForDue(payment, dueCents);
  // Loop t24 — the invoice question is asked only for the payment typed against the price of the draft on screen: while a newer price
  // is on its way, or the tenders have not yet followed it, the pair (draft, payment) is stale and its answer would be a false refusal
  // (« Les moyens font 50,00 € pour 37,50 € dus. ») drawn for a second on the nominal path. Meanwhile the block is drawn pending (`invoiceAwaiting`, loop t25).
  const paymentTyped = payNow && Boolean(draft) && Boolean(paymentBody(payment));
  const invoiceDraft = useMemo(
    () => (paymentTyped && preview.fresh && payment.dueCents === dueCents ? { ...draft, payment: paymentBody(payment) } : null),
    [paymentTyped, preview.fresh, payment, dueCents, draft],
  );
  const invoiceAwaiting = paymentTyped && !invoiceDraft;
  // The invoice question waits (null) while the typed payment catches up with a new price: back on the same pair it reuses its answer.
  const invoicePreview = useResourceBookingPreview({ draft: invoiceDraft, enabled: open, reuseOnReenable: true });
  const qontoReady = Boolean(price ? price.invoiceReady : booking?.invoiceReady);
  // Rule 44 (R35-C-L1) — a payment on the books whose invoice is still to make, or was cancelled in Qonto (A2).
  const invoiceLater = Boolean(booking?.paid && booking.payment?.onTheBooks && (!booking.invoice || booking.invoice.cancelled));
  // Loop t2 B2-7 (outside-visit rule 54) — whether « Payé maintenant » can make the invoice is the server's answer for the payment typed.
  // Loop t3 UI3-4/UI3-5 — the pending block keeps the place of the answer (loop t21 `reserve`); the save waits for the answer to the payment typed.
  // Loop t25 — while the typed payment waits (`invoiceAwaiting`) or its answer is on its way, no answer is current for it: the block is drawn
  // pending (checkbox disabled, as ticked as the operator left it, at the reserved height) instead of an older payment's answer (owner
  // decision: no action on an unknown value).
  const invoiceAnswer = invoiceDraft && invoicePreview.fresh && invoicePreview.price ? invoicePreview.price.invoiceable || null : null;
  const invoiceOffered = Boolean(invoiceAnswer && invoiceAnswer.ok) || invoiceLater;
  const draftInternalCash = Boolean(invoiceAnswer && invoiceAnswer.code === 'INTERNAL_CASH');
  const draftRefusal = invoiceAnswer && !invoiceAnswer.ok && !invoiceAnswer.silent && !draftInternalCash ? invoiceAnswer.reason : null;
  const wantsInvoice = invoiceOffered && invoiceChecked && qontoReady;
  // Loop t21 UI21-1 — until the server answers for the payment typed, the block is drawn pending at the offered state's height (checkbox
  // disabled, ticked as the default card line will tick it), so the answer fills it instead of swapping a caption for the checkbox; any
  // outcome keeps that height while « Maintenant » can invoice (`reserve`).
  const invoicePending = qontoReady && payNow && Boolean(draft) && !invoiceAnswer && (!payment || Boolean(invoiceDraft) || invoiceAwaiting);
  // Loop t22 UI22-2 — the save button already names the invoice the pending block draws ticked, so the accepted answer (the nominal path)
  // changes nothing on screen but the box's enabled state; a refusal gives the plain label back.
  const invoiceDrawn = wantsInvoice || (invoicePending && (invoiceChecked || !payment));
  const durationForOffer = durationMinutes - Number(price?.freeMinutesApplied || 0);
  // The money-dialog contract (plugins-phase-1-sdk rule 58): the price and the invoice question of the payment typed, each judged by the
  // draft it answered; the lines' report by the due on screen; every field of the booking answered.
  const gate = useMoneyCommit({
    previews: [preview, ...(invoiceDraft ? [invoicePreview] : [])],
    dueCents,
    tenders: payment,
    splitting: payNow,
    questions: [
      date, selectedStart, selectedEnd, isChronological, meetsMinimumDuration, externalMode ? clientName.trim() : selectedClient, slotAvailable,
      !invoiceAwaiting,
    ].map(Boolean),
  });
  const paymentNow = payNow ? gate.tendersNow : paymentForScreen;
  const canSave = gate.ready;
  // Loop t23 — after a failed request the last answer keeps the summary's layout with every amount « — » (`priceUnknown`), so the
  // « Temps offert » stepper the operator is using stays mounted; the reason and « Réessayer » stay until a new answer.
  const priceUnknown = Boolean(draft && !price && preview.failed && preview.last);
  const shownPrice = draft ? (price || (priceUnknown ? preview.last : null)) : null;
  const showRefusal = Boolean(draft && preview.refusal && !preview.pending);
  const showUnavailable = Boolean(draft && preview.error);


  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth fullScreen={fullScreen}>
      <DialogTitle>
        {booking ? 'Modifier la réservation' : 'Nouvelle réservation'}
        <Typography variant="caption" sx={{ display: 'block', color: 'text.secondary', mt: 0.25 }}>
          {resource?.name} · {openTime}–{closeTime}{minimumDurationMinutes > 0 ? ` · Min ${minimumDurationMinutes} min` : ''}{turnoverMinutes > 0 ? ` · Remise en état ${turnoverMinutes} min` : ''}
        </Typography>
      </DialogTitle>
      <DialogContent sx={{ p: { xs: 1.5, sm: 2 } }}>
        {savedWarning ? (
          <Alert severity="warning" role="status">
            Enregistré à {formatCurrency(savedWarning.stored)} — l'aperçu affichait {formatCurrency(savedWarning.displayed)}.
          </Alert>
        ) : (
        /* Planning left; on a phone the price summary comes first and stays in view while the planner is tapped */
        <Box
          sx={{
            display: 'grid',
            columnGap: 2.5,
            rowGap: 2,
            alignItems: 'start',
            gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: '240px minmax(0, 1fr)' },
            gridTemplateAreas: { xs: '"summary" "left" "form"', sm: '"left summary" "left form"' },
            gridTemplateRows: { sm: 'auto 1fr' },
          }}
        >

          {/* LEFT: date picker + day planner */}
          <Box sx={{ gridArea: 'left', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
            <TextField
              label="Date"
              type="date"
              value={date}
              onChange={(e) => { setDate(e.target.value); setSelectedStart(''); setSelectedEnd(''); }}
              disabled={!editable}
              fullWidth
              size="small"
              slotProps={{
                inputLabel: { shrink: true }
              }}
            />
            <MiniDayPlanner
              date={date}
              occupiedSlots={occupiedSlots}
              selectedStart={selectedStart}
              selectedEnd={selectedEnd}
              onTimeSelect={handleTimeSelect}
              openTime={openTime}
              closeTime={closeTime}
              slotDuration={BOOKING_STEP_MINUTES}
              minimumDuration={minimumDurationMinutes}
              disabled={!editable}
            />
          </Box>

          {/* Price summary — every figure is the server's answer */}
          <FocusKeeper
            sx={{
              gridArea: 'summary',
              minWidth: 0,
              position: { xs: 'sticky', sm: 'static' },
              top: 0,
              zIndex: 2,
              bgcolor: 'background.paper',
            }}
          >
            {selectedStart && selectedEnd ? (
              <Box
                aria-busy={preview.pending}
                sx={{
                  position: 'relative', overflow: 'hidden', minHeight: 64,
                  px: 1.5, py: 1, borderRadius: 1,
                  border: 1,
                  borderColor: slotAvailable && !showRefusal ? 'divider' : 'error.main',
                  bgcolor: slotAvailable && !showRefusal ? 'background.paper' : 'error.light',
                }}
              >
                {hasEquipment && (
                  <QuantityField
                    size="small"
                    label="Personnes"
                    value={people}
                    min={1}
                    max={maxPeople}
                    onCommit={setPeople}
                    disabled={!editable || Boolean(booking?.paid)}
                    sx={{ width: { xs: '100%', sm: 180 }, mb: 1 }}
                  />
                )}
                {shownPrice ? (
                  <ResourceBookingSummary
                    price={shownPrice}
                    pending={preview.pending}
                    unknown={priceUnknown}
                    heading={`${selectedStart} → ${selectedEnd} · ${formatDuration(durationMinutes)}`}
                    offerSlot={(
                      <OfferedTimeField
                        value={offeredMinutes}
                        max={durationForOffer}
                        onChange={setOfferedMinutes}
                        refusal={showRefusal && /offert/i.test(preview.refusal || '') ? preview.refusal : null}
                        disabled={!editable || Boolean(booking?.paid)}
                      />
                    )}
                  />
                ) : (
                  <Typography variant="body2" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                    {selectedStart} → {selectedEnd} · {formatDuration(durationMinutes)}
                    {draft && preview.pending && !showUnavailable && (
                      <Box component="span" sx={{ fontWeight: 400, color: 'text.secondary' }}> · Calcul du prix…</Box>
                    )}
                  </Typography>
                )}
                {showUnavailable && (
                  <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', columnGap: 1 }}>
                    <Typography variant="body2" sx={{ color: 'error.main' }}>Prix indisponible</Typography>
                    <Button size="small" onClick={preview.retry} sx={{ minHeight: 44, minWidth: 44 }}>Réessayer</Button>
                  </Box>
                )}
                {showRefusal ? (
                  <Typography variant="caption" color="error.main" sx={{ display: 'block' }}>{preview.refusal}</Typography>
                ) : (
                  <>
                    {!slotAvailable && (
                      <Typography variant="caption" color="error.main" sx={{ display: 'block' }}>Chevauche une réservation ou une remise en état</Typography>
                    )}
                    {!meetsMinimumDuration && (
                      <Typography variant="caption" color="error.main" sx={{ display: 'block' }}>Durée minimale {minimumDurationMinutes} min requise</Typography>
                    )}
                    {selectedStart && selectedEnd && !isChronological && (
                      <Typography variant="caption" color="error.main" sx={{ display: 'block' }}>
                        L'heure de fin doit être après l'heure de début.
                      </Typography>
                    )}
                  </>
                )}
                {draft && preview.pending && (
                  <LinearProgress
                    aria-label="Calcul du prix"
                    sx={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 2, bgcolor: 'transparent' }}
                  />
                )}
              </Box>
            ) : (
              <Box sx={{ px: 1.5, py: 1, borderRadius: 1, bgcolor: 'action.hover' }}>
                <Typography variant="caption" color="text.secondary">
                  Créneau à sélectionner dans le planning
                </Typography>
              </Box>
            )}
          </FocusKeeper>

          {/* RIGHT: client + form — loop t22 UI22-1: an answer that removes the control holding the focus (the « Facture » address on a
              refusal, « Caisse interne », a silent answer) leaves the focus on the nearest region still drawn, never on the page. */}
          <FocusKeeper sx={{ gridArea: 'form', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
            <Box sx={{ display: 'flex', gap: 1.25 }}>
              <FormControl fullWidth size="small">
                <InputLabel>Heure début</InputLabel>
                <Select
                  label="Heure début"
                  value={selectedStart}
                  disabled={!editable}
                  onChange={(e) => {
                    const nextStart = e.target.value;
                    setSelectedStart(nextStart);
                    if (selectedEnd && nextStart && timeToMinutes(selectedEnd) <= timeToMinutes(nextStart)) {
                      setSelectedEnd('');
                    }
                  }}
                >
                  <MenuItem value="">
                    <em>Choisir</em>
                  </MenuItem>
                  {timeOptions.map((time) => {
                    const disabled = isStartOptionDisabled(time);
                    return (
                      <MenuItem key={`start-${time}`} value={time} disabled={disabled} sx={disabled ? { color: 'text.disabled' } : undefined}>
                        {time}
                      </MenuItem>
                    );
                  })}
                </Select>
              </FormControl>

              <FormControl fullWidth size="small">
                <InputLabel>Heure fin</InputLabel>
                <Select
                  label="Heure fin"
                  value={selectedEnd}
                  disabled={!selectedStart || !editable}
                  onChange={(e) => setSelectedEnd(e.target.value)}
                >
                  <MenuItem value="">
                    <em>Choisir</em>
                  </MenuItem>
                  {endTimeOptions.map((time) => {
                    const disabled = isEndOptionDisabled(time);
                    return (
                      <MenuItem key={`end-${time}`} value={time} disabled={disabled} sx={disabled ? { color: 'text.disabled' } : undefined}>
                        {time}
                      </MenuItem>
                    );
                  })}
                </Select>
              </FormControl>
            </Box>

            <Divider />

            {/* Client toggle */}
            <FormControlLabel
              control={<Switch checked={!externalMode} onChange={(e) => setExternalMode(!e.target.checked)} size="small" disabled={!editable} />}
              label={<Typography variant="body2">Client enregistré</Typography>}
            />

            {externalMode ? (
              <>
                <TextField
                  label="Nom du client *"
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  disabled={!editable}
                  fullWidth
                  size="small"
                />
                <TextField
                  label="Téléphone"
                  value={clientPhone}
                  onChange={(e) => setClientPhone(e.target.value)}
                  disabled={!editable}
                  fullWidth
                  size="small"
                />
              </>
            ) : (
              <ClientPickerField
                options={clients}
                value={selectedClient}
                onChange={setSelectedClient}
                disabled={!editable}
              />
            )}

            {/* Property (optional) */}
            <FormControl fullWidth size="small">
              <InputLabel>Logement (optionnel)</InputLabel>
              <Select
                value={propertyId}
                label="Logement (optionnel)"
                onChange={(e) => setPropertyId(e.target.value)}
                disabled={!editable}
              >
                <MenuItem value="">— Aucun —</MenuItem>
                {properties.map((p) => <MenuItem key={p.id} value={String(p.id)}>{p.name}</MenuItem>)}
              </Select>
            </FormControl>

            {/* Notes */}
            <TextField
              label="Notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              fullWidth
              multiline
              rows={2}
              size="small"
            />

            {/* Payment (rule 11, Q9): at the arrival by default, or now with the fiches' tender lines */}
            <Divider />
            <Box sx={{ display: 'grid', gap: 1.25 }}>
              <Typography variant="body2" sx={{ fontWeight: 700 }}>Paiement</Typography>
              {booking?.paid ? (
                <Alert
                  severity="success"
                  action={editable ? (
                    <Button size="small" color="inherit" onClick={() => setConfirming('payment')} disabled={saving} sx={{ minHeight: 44 }}>Retirer le paiement</Button>
                  ) : null}
                >
                  Encaissé : {booking.payment?.label || 'Moyen non saisi'}, {formatCurrency(booking.totalPrice)}, le {dayMonth(booking.payment?.paidAt)}.
                </Alert>
              ) : (
                <>
                  <ToggleButtonGroup
                    exclusive
                    size="small"
                    value={payWhen}
                    onChange={(_, next) => { if (next) { setPayWhen(next); setPayment(null); setInvoiceChecked(false); } }}
                    aria-label="Moment du paiement"
                  >
                    <ToggleButton value="arrival" sx={{ minHeight: 44, px: 2 }}>À l'arrivée</ToggleButton>
                    <ToggleButton value="now" disabled={!price || !(price.total > 0)} sx={{ minHeight: 44, px: 2 }}>Maintenant</ToggleButton>
                  </ToggleButtonGroup>
                  {payWhen === 'arrival' ? (
                    <Typography variant="caption" color="text.secondary">Le paiement et la facture se feront dans le sas d'arrivée, le jour de la séance.</Typography>
                  ) : (price && price.total > 0 && (
                    <BookingPaymentFields
                      error={paymentError}
                      dueCents={dueCents}
                      value={payment}
                      onChange={(next) => {
                        setPayment(next);
                        if (!payment || hasCard(next) !== hasCard(payment)) setInvoiceChecked(hasCard(next));
                      }}
                    />
                  ))}
                </>
              )}
            </Box>

            {booking?.noShow && <Alert severity="info">Client absent : la visite est close.</Alert>}
            {actionError && <Alert severity="error">{actionError}</Alert>}
            {invoiceDraft && invoicePreview.refusal && <Alert severity="error">{invoicePreview.refusal}</Alert>}
            {invoiceDraft && invoicePreview.error && <ErrorAlert message={INVOICE_PREVIEW_FAILED} onRetry={invoicePreview.retry} />}
            {(payNow || booking?.invoice || invoiceOutcome || invoiceLater) && (
              <Box sx={{ display: 'grid', gap: 1.25 }}>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>Facture</Typography>
                {invoiceOutcome && invoiceOutcome.code !== 'QONTO_NEEDS_ADDRESS' && <Alert severity="error">{invoiceOutcome.message}</Alert>}
                <BookingInvoiceBlock
                  booking={booking}
                  qontoReady={qontoReady}
                  offered={invoiceOffered || Boolean(invoiceOutcome)}
                  checked={invoiceChecked || (invoicePending && !payment)}
                  pending={invoicePending}
                  reserve={qontoReady && payNow}
                  onCheck={setInvoiceChecked}
                  billing={billing}
                  onBilling={setBilling}
                  addressAsked={Boolean(invoiceOutcome && invoiceOutcome.code === 'QONTO_NEEDS_ADDRESS')}
                  internalCash={draftInternalCash}
                  reason={draftRefusal}
                  cardDay={dayMonth(booking?.payment?.paidAt || payment?.paidAt)}
                  onIssue={issueLater}
                  onAttach={attachInvoice}
                  onPickTransaction={pickTransaction}
                  showAddress={externalMode}
                  busy={saving}
                />
              </Box>
            )}
          </FocusKeeper>
        </Box>
        )}
      </DialogContent>
      {/* specs/plugins/plugins-phase-1-sdk.md rule 58 (I4) — the save goes busy on its click: the focus stays in the row. */}
      <MoneyActions>
        {savedWarning ? (
          <Button variant="contained" onClick={onClose} sx={{ minHeight: 44 }}>Fermer</Button>
        ) : (
          <>
            {booking && (
              <Button color="error" onClick={() => setConfirming('delete')} disabled={saving || booking.frozen || booking.paid} sx={{ mr: 'auto', minHeight: 44 }}>
                Supprimer
              </Button>
            )}
            {booking && booking.actions && booking.actions.noShow && (
              <Button color="warning" onClick={() => setConfirming('noshow')} disabled={saving} sx={{ minHeight: 44 }}>Client absent</Button>
            )}
            {/* Loop t2 UI2-7 — the row's `actions.arrive` (the server's day window); an arrived visit stays openable. */}
            {booking && onArrival && ((booking.external && booking.arrived) || (booking.actions && booking.actions.arrive)) && (
              <Button onClick={() => onArrival(booking)} disabled={saving} sx={{ minHeight: 44 }}>
                {booking.arrived ? "Voir l'arrivée" : 'Arrivée'}
              </Button>
            )}
            <Button onClick={onClose} disabled={saving}>Annuler</Button>
            <Button variant="contained" onClick={handleSave} disabled={invoiceOutcome ? saving : (!canSave || saving)} sx={{ minHeight: 44 }}>
              {saving ? 'Enregistrement…' : (invoiceOutcome ? 'Créer la facture' : (draft && preview.pending ? 'Calcul du prix…' : (invoiceDrawn ? 'Enregistrer et facturer' : 'Enregistrer')))}
            </Button>
          </>
        )}
      </MoneyActions>
      <ConfirmDialog
        open={Boolean(confirming)}
        onClose={() => setConfirming(null)}
        onConfirm={() => {
          const what = confirming;
          setConfirming(null);
          if (what === 'delete') onDelete(booking.id);
          else if (what === 'noshow') markNoShow();
          else takeBackPayment();
        }}
        title={{ delete: 'Supprimer la réservation ?', noshow: 'Client absent ?', payment: 'Retirer le paiement ?' }[confirming] || ''}
        message={{
          delete: 'La réservation quitte le planning.',
          noshow: 'Les lignes non payées sont annulées. Les paiements déjà pris restent enregistrés.',
          payment: `${formatCurrency(Number(booking?.totalPrice || 0))} ne seront plus comptés comme encaissés.`,
        }[confirming] || ''}
        confirmLabel={{ delete: 'Supprimer', noshow: 'Confirmer', payment: 'Retirer' }[confirming] || 'Confirmer'}
        confirmColor={confirming === 'noshow' ? 'warning' : 'error'}
      />
    </Dialog>
  );
}
