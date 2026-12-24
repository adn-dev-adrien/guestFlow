/**
 * OutsideBookingPage — the fiche of a booking made outside a stay, at `/passages/:bookingId`, and the page that creates one at `/passages/nouveau`
 * (specs/resources/outside-booking-fiche-page.md rules 1-14, 22-30). It takes the form of a stay's reservation fiche, built from the same shared parts:
 * the frame, the section cards, the client card, the tile strip, the option rows, the adjusted price, the payment ledger, the summary rows, the history
 * panel and the unsaved-changes guard.
 *
 * It opens from where the operator clicked, with `?from=`, and every way out (back, « Annuler », « Enregistrer », « Supprimer ») returns there (rules 4, 7-9).
 * It renders what the server answers — `GET /resource-bookings/:id/fiche` and the draft's preview — and computes no price, date or status (CLAUDE.md §6.0).
 * The arrival (« Accueil ») opens the visit's mini SAS on top of the fiche (rule 11).
 */
import React, {
  useCallback, useEffect, useMemo, useRef, useState,
} from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  Alert, Box, Checkbox, FormControlLabel, Tooltip, Typography,
} from '@mui/material';
import ChecklistIcon from '@mui/icons-material/Checklist';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ExitToAppIcon from '@mui/icons-material/ExitToApp';
import DeleteIcon from '@mui/icons-material/Delete';
import PersonOffIcon from '@mui/icons-material/PersonOff';
import {
  api, ConfirmDialog, ErrorAlert, FicheLayout, HistoryPanel, LoadingState, PageActionBar, StatusBadge, formatCurrency, getFromParam, navigateBackWithFrom,
  useToast, useUnsavedGuard, useSlot, Contribution, useSasDeepLink, Slot,
} from '../sdk';
import ResourceArrivalDialog from './ResourceArrivalDialog';
import ResourceDepartureDialog from './ResourceDepartureDialog';
import useResourceBookingForm, { LEDGER_KEYS, normalizeResource, optionsBody } from './useResourceBookingForm';
import {
  ClientCard, NotesCard, ParticipantsCard, SavedWarning, SeanceCard,
} from './ResourceBookingForm';
import { FinanceCard, OptionsCard, SessionSummary } from './ResourceBookingMoney';

const CARD_TONES = { paid: 'success', toCollect: 'error', remaining: 'warning', absent: 'info' };
const dayMonth = (iso) => (iso ? iso.split('-').reverse().slice(0, 2).join('/') : '');
const NOT_FOUND = 'Réservation introuvable.';

// The journal of the visit (`{ at, text, actor }`, newest first) in the history panel's rows.
const historyEntriesOf = (history) => history.map((entry, index) => ({
  id: index,
  eventType: 'update',
  createdAt: entry.at,
  changes: [{
    field: 'event', label: entry.text, kind: 'changed', fromText: null, toText: entry.actor || null,
  }],
  derived: [],
}));

const ARRIVAL_ONLY = ['arrival'];

function FicheScreen({
  fiche: loaded, resource, initial, isNew, bookingId,
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { showSuccess, showError, showWarning } = useToast();
  const from = getFromParam(searchParams);
  const goBack = useCallback(() => navigateBackWithFrom(navigate, from), [navigate, from]);

  const [fiche, setFiche] = useState(loaded);
  const form = useResourceBookingForm({ resource, fiche, initial });
  const {
    values, baselineValues, dirty, preview, gate, ownId, durationMinutes, reset,
  } = form;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState((location.state && location.state.error) || null);
  // specs/resources/outside-booking-client-record.md rules 3, 8 — the server's refusal about the booking's client is said on the Client card, not above the page.
  const [clientError, setClientError] = useState(null);
  const [savedWarning, setSavedWarning] = useState((location.state && location.state.savedWarning) || null);
  const [confirming, setConfirming] = useState(null);
  // Rule 10 of specs/emails/stay-confirmation-calendar-invitation.md — « Prévenir le client par e-mail » on the delete confirmation: unticked each time it opens, shown only when the server offers it.
  const [notifyClient, setNotifyClient] = useState(false);
  const [refundAsk, setRefundAsk] = useState(null);
  const confirmRefundRef = useRef(false);
  // specs/guest-app/guest-bath-session-move.md rule 8 — a bath that heats or is lit is moved only after « Déplacer quand même ».
  const [heatingAsk, setHeatingAsk] = useState(false);
  const confirmHeatingRef = useRef(false);
  const heatingAfterRef = useRef(null);
  const [arrivalOpen, setArrivalOpen] = useState(false);
  // specs/resources/resource-ignition-and-session-push.md rule 8 — the session-start push opens the visit's arrival SAS (`/passages/:id?sas=arrival`); on a new session there is none to open.
  const openArrivalFromLink = useCallback(() => setArrivalOpen(true), []);
  useSasDeepLink({
    onLink: openArrivalFromLink, idParam: null, modes: ARRIVAL_ONLY, enabled: !isNew,
  });
  const [departureOpen, setDepartureOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [invoiceOutcome, setInvoiceOutcome] = useState(null);
  const [acting, setActing] = useState(false);
  const savingRef = useRef(false);

  const booking = fiche ? fiche.booking : null;
  const mailOffered = Boolean(booking && booking.cancellationMail && booking.cancellationMail.offered);
  const editable = !(booking && booking.frozen) && !(booking && booking.noShow);
  const canSave = dirty && gate.ready && !saving;

  // The fiche as the server now has it: every write is answered by a read, and the form starts again from it.
  const refresh = useCallback(async () => {
    const res = await api.getResourceBookingFiche(bookingId);
    setFiche(res.fiche);
    reset(res.fiche);
    return res.fiche;
  }, [bookingId, reset]);

  const saleBodyOf = () => {
    const body = {};
    const before = baselineValues;
    if (JSON.stringify(optionsBody(values.options).filter((o) => o.quantity > 0)) !== JSON.stringify(optionsBody(before.options).filter((o) => o.quantity > 0))) body.options = optionsBody(values.options);
    if (values.adjusted !== before.adjusted || values.reduction !== before.reduction) {
      body.session = {
        adjustedCents: values.adjusted === '' ? null : Math.round(Number(values.adjusted) * 100),
        reductionPercent: values.reduction === '' ? null : Number(values.reduction),
      };
    }
    const frozen = Object.fromEntries(LEDGER_KEYS.filter((key) => values.ledger[key] !== before.ledger[key]).map((key) => [key, values.ledger[key]]));
    if (Object.keys(frozen).length) body.ledger = frozen;
    return Object.keys(body).length ? body : null;
  };

  // Booking, then its party, then the sale (options, adjusted price, frozen amount): each the server's own step, in the order that lets the later ones read the earlier.
  // A step the server refuses stops there: what was written stays, the fiche is read again, and the reason is said.
  async function save(afterAction) {
    if (savingRef.current || !dirty || !gate.ready) return false;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    setClientError(null);
    setSavedWarning(null);
    let wrote = false;
    let id = ownId;
    try {
      // A client made on this fiche is written with the booking, not before (clients rule 13).
      let { client } = values;
      if (!client && values.pendingClient) {
        const made = await api.createClient(values.pendingClient);
        client = { id: made.id, firstName: made.firstName, lastName: made.lastName };
        form.patch({ client, pendingClient: null });
      }
      const data = {
        date: values.date,
        startTime: values.startTime,
        endTime: values.endTime,
        notes: values.notes,
        offeredMinutes: values.offeredMinutes,
        propertyId: values.propertyId || null,
        displayedTotal: preview.price ? preview.price.total : undefined,
        clientId: client ? client.id : null,
      };
      let warning;
      if (isNew) {
        const created = await api.createResourceBooking({ resourceId: resource.id, ...data, ...(resource.hasEquipment ? { people: values.people } : {}) });
        wrote = true;
        id = created.id;
        warning = created.warning;
        // One save from the operator's side: the options typed go through the sale write once the booking exists; a refusal leaves the created booking open with its reason.
        const sale = saleBodyOf();
        if (sale) await api.writeResourceVisitSale(id, sale);
      } else {
        const updated = await api.updateResourceBooking(id, { ...data, ...(confirmHeatingRef.current ? { confirmHeatingMove: true } : {}) });
        wrote = true;
        warning = updated.warning;
        const storedPeople = Number(booking.people) > 0 ? Number(booking.people) : baselineValues.people;
        if (values.people !== storedPeople) await api.setResourceBookingPeople(id, values.people);
        const sale = saleBodyOf();
        if (sale) await api.writeResourceVisitSale(id, { ...sale, ...(confirmRefundRef.current ? { confirmRefund: true } : {}) });
      }
      showSuccess('Séance enregistrée.');
      // Rule 8 — the save leaves the fiche only when nothing is left to read: a stored price that is not the one displayed stays.
      if (warning) {
        setSavedWarning(warning);
        if (isNew) navigate({ pathname: `/passages/${id}`, search: location.search }, { replace: true, state: { savedWarning: warning } });
        else await refresh();
        return true;
      }
      // The edits are written: the leaving that follows must not be taken for an unsaved one (the form's dirty state has not caught up yet).
      releaseGuard();
      if (afterAction) afterAction();
      else goBack();
      return true;
    } catch (err) {
      // A paid line lowered: the booking is written, the sale waits for the operator's word on the refund — the draft stays as typed.
      if (err && err.code === 'SESSION_MOVE_LOCKED' && !confirmHeatingRef.current) {
        heatingAfterRef.current = afterAction || null;
        setHeatingAsk(true);
        return false;
      }
      if (err && err.code === 'LINE_PAID' && !confirmRefundRef.current) {
        setRefundAsk({ message: err.message });
        return false;
      }
      const reason = err && err.message ? err.message : 'Séance non enregistrée.';
      if (err && (err.code === 'CLIENT_EMAIL_REQUIRED' || err.code === 'CLIENT_REQUIRED')) setClientError(reason);
      else setError(reason);
      if (wrote && !isNew) await refresh().catch(() => {});
      else if (wrote && isNew) navigate({ pathname: `/passages/${id}`, search: location.search }, { replace: true, state: { error: `Séance créée, mais ${reason.charAt(0).toLowerCase()}${reason.slice(1)}` } });
      return false;
    } finally {
      confirmRefundRef.current = false;
      confirmHeatingRef.current = false;
      savingRef.current = false;
      setSaving(false);
    }
  }

  const { requestLeave, releaseGuard, dialog: unsavedDialog } = useUnsavedGuard({
    isDirty: dirty,
    save: async (action) => { await save(action); },
    saveDisabledReason: gate.ready ? null : 'Calcul du prix en cours ou séance incomplète.',
  });

  // The actions on a stored booking: each answers with the server's state, and the fiche reads it again.
  async function act(run, failure) {
    setActing(true);
    setError(null);
    try {
      await run();
      await refresh();
    } catch (err) {
      setError(err.message || failure);
    } finally {
      setActing(false);
    }
  }
  const takeBackPayment = () => act(() => api.clearResourceBookingPayment(ownId), 'Action impossible.');
  const markNoShow = () => act(() => api.markResourceNoShow(ownId), 'Action impossible.');
  const issueInvoice = () => act(async () => {
    try { await api.issueResourceBookingInvoice(ownId); setInvoiceOutcome(null); } catch (err) {
      setInvoiceOutcome({ code: err.code || null, message: err.message });
      throw err;
    }
  }, 'Facture non créée.');
  const attachInvoice = () => act(() => api.attachResourceBookingInvoice(ownId), 'Action impossible.');
  const pickTransaction = (transactionId) => act(() => api.attachResourceBookingInvoice(ownId, { transactionId }), 'Action impossible.');
  const refreshTariffs = () => act(() => api.updateResourceBooking(ownId, {
    date: baselineValues.date, startTime: baselineValues.startTime, endTime: baselineValues.endTime,
  }), 'Tarifs non actualisés.');

  const deleteBooking = async (notify) => {
    try {
      const answer = await api.deleteResourceBooking(ownId, { notifyClient: notify });
      const warning = answer && answer.mail && answer.mail.warning;
      if (warning) showWarning(warning);
      else showSuccess('Séance supprimée.');
      navigateBackWithFrom(navigate, from);
    } catch (err) {
      showError(err.message || 'Impossible de supprimer la séance.');
    }
  };

  const submitMark = async (row, { date, tenders, shortfall }) => {
    try {
      await api.payResourceVisit(ownId, { paidAt: date, tenders, ...(shortfall ? { shortfall } : {}) });
      await refresh();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message || 'Paiement non enregistré.', field: err.field || null };
    }
  };
  const modifySettlement = async (settlementId, { date, tenders, shortfall }) => {
    try {
      await api.amendResourceVisitPayment(ownId, settlementId, {
        tenders, ...(shortfall ? { shortfall } : {}), paidAt: date, version: fiche.version,
      });
      await refresh();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message || 'Paiement non modifié.', field: err.field || null };
    }
  };

  const takeBackCheque = async (paymentId, { saleId }) => {
    try {
      await api.takeBackSaleCheque(saleId, paymentId);
      await refresh();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message || 'Chèque non retiré.' };
    }
  };

  // The summary: the stored one while the fiche is as stored, the preview's for the draft on screen otherwise (rule 29).
  const stored = fiche ? fiche.summary : null;
  const answered = preview.price && preview.price.summary ? preview.price.summary : null;
  const summary = isNew || dirty ? (answered || (isNew ? null : stored)) : stored;
  const pricePending = Boolean(form.draft && preview.pending);
  const priceError = Boolean(form.draft && preview.error);
  const subtitle = [resource.name, values.date ? dayMonth(values.date) : null, values.startTime && values.endTime ? `${values.startTime}–${values.endTime}` : null].filter(Boolean).join(' · ');
  const namedClient = values.client || values.pendingClient;
  const clientLabel = namedClient ? `${namedClient.firstName || ''} ${namedClient.lastName || ''}`.trim() : '';
  const cardState = booking && booking.cardState;

  // specs/guest-app/guest-app-bath-session-access.md rule 4 — icons a plugin puts in the page bar, each opening a dialog of its own (the booking's « Mon bain » link).
  const barActions = useSlot('outsideBooking.barActions');
  const [barDialogKey, setBarDialogKey] = useState(null);

  const actionsBefore = isNew ? [] : [
    {
      icon: booking && booking.arrivalSasDone ? <CheckCircleIcon /> : <ChecklistIcon />,
      tooltip: booking && booking.arrivalSasDone ? 'Revoir l’accueil' : 'Accueil',
      onClick: () => setArrivalOpen(true),
      color: booking && booking.arrivalSasDone ? 'success' : 'info',
    },
    ...(booking.arrivalSasDone ? [{
      icon: booking.departureSasDone ? <CheckCircleIcon /> : <ExitToAppIcon />,
      tooltip: booking.departureSasDone ? 'Revoir le départ' : 'Départ',
      onClick: () => setDepartureOpen(true),
      color: booking.departureSasDone ? 'success' : 'info',
    }] : []),
    ...(booking.actions && booking.actions.noShow ? [{
      icon: <PersonOffIcon />, tooltip: 'Client absent', onClick: () => setConfirming('noshow'), color: 'warning', disabled: acting,
    }] : []),
    ...barActions.map((c) => {
      const BarIcon = c.Icon;
      return {
        icon: <BarIcon />, tooltip: c.tooltip, onClick: () => setBarDialogKey(c.key), color: 'info',
      };
    }),
  ];
  const actionsAfter = isNew ? [] : [{
    icon: <DeleteIcon />, tooltip: 'Supprimer', onClick: () => { setNotifyClient(false); setConfirming('delete'); }, color: 'error', disabled: saving || Boolean(booking.frozen || booking.paid),
  }];

  // Rule 3 — only a payment taken on the booking before its sale document existed (the server's entry `booking`): a payment of the sale is the sale's.
  const paidOnTheBooks = Boolean(booking && booking.paid && booking.payment && booking.payment.onTheBooks);
  const legacyPayment = paidOnTheBooks
    && Boolean(fiche && fiche.summary && (fiche.summary.payments || []).some((payment) => payment.paymentKey === 'booking'));
  const invoicedTip = booking && booking.frozen
    ? `${booking.invoice && booking.invoice.number ? `Facture ${booking.invoice.number}` : 'Facturée'} · à annuler dans Qonto pour modifier la séance`
    : null;
  const invoice = {
    booking: booking || {},
    qontoReady: Boolean(booking && booking.invoiceReady),
    later: Boolean(paidOnTheBooks && (!booking.invoice || booking.invoice.cancelled)),
    outcome: invoiceOutcome,
    issue: issueInvoice,
    attach: attachInvoice,
    pickTransaction,
    busy: acting,
  };
  const offeredMax = Math.max(0, durationMinutes - Number((preview.price && preview.price.freeMinutesApplied) || 0));

  const summaryNode = (
    <SessionSummary
      form={form}
      summary={summary}
      subtitle={subtitle}
      isNew={isNew}
      stored={stored}
      pricePending={pricePending}
      priceError={priceError}
      onRetry={preview.retry}
      offeredMax={offeredMax}
      editable={editable}
    />
  );
  const headline = useMemo(() => (summary ? { label: 'Total de la séance', amount: (summary.totalCents || 0) / 100 } : null), [summary]);

  return (
    <Box sx={{ pb: { xs: 0, lg: 4 } }}>
      <PageActionBar
        title={isNew ? 'Nouvelle séance' : 'Modifier la séance'}
        onBack={() => requestLeave(goBack)}
        subtitle={!isNew && (cardState || invoicedTip || (booking && booking.arrivalSasDone)) ? (
          <>
            {cardState && <StatusBadge status={CARD_TONES[cardState.state] || 'neutral'} label={cardState.label} />}
            {invoicedTip && (
              <Tooltip title={invoicedTip}>
                <Box component="span" role="note" aria-label={invoicedTip} tabIndex={0} sx={{ display: 'inline-flex' }}><StatusBadge status="neutral" label="Facturée" /></Box>
              </Tooltip>
            )}
            {booking.arrivalSasDone && !booking.departureSasDone && <StatusBadge status="success" label="Arrivé" />}
            {booking.departureSasDone && <StatusBadge status="neutral" label="Parti" />}
          </>
        ) : null}
        centerFrom="lg"
        identity={[clientLabel, subtitle].filter(Boolean).join(' · ')}
        identityBelow="lg"
        center={clientLabel ? (
          <>
            <Typography variant="body2" sx={{ fontWeight: 600, lineHeight: 1.2, maxWidth: 340, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{clientLabel}</Typography>
            <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.2, whiteSpace: 'nowrap' }}>{subtitle}</Typography>
          </>
        ) : null}
        actionsBefore={actionsBefore}
        onSave={() => save()}
        saveDisabled={!canSave}
        saveBusy={saving}
        saveTooltip={pricePending ? 'Calcul du prix…' : 'Enregistrer'}
        onCancel={() => requestLeave(goBack)}
        actionsAfter={actionsAfter}
      />
      {barActions.filter((c) => c.key === barDialogKey).map((c) => (
        <Contribution key={c.key} pluginId={c.pluginId}>
          <c.Dialog open bookingId={booking && booking.id} onClose={() => setBarDialogKey(null)} />
        </Contribution>
      ))}

      <FicheLayout
        summary={summaryNode}
        headline={headline}
        history={!isNew && fiche ? (
          <HistoryPanel entries={historyEntriesOf(fiche.history)} loading={false} open={historyOpen} onToggle={() => setHistoryOpen((open) => !open)} />
        ) : null}
      >
        <Box sx={{ display: 'grid', gap: 2.5, alignContent: 'start', minWidth: 0 }}>
          <SavedWarning warning={savedWarning} formatAmount={formatCurrency} />
          {error && <Alert severity="error">{error}</Alert>}

          <SeanceCard form={form} resource={resource} editable={editable} />
          {/* specs/guest-app/guest-app-arrival-signal.md rule 15 — « Arrivé à 18 h 42 (signalé par le client) », right under the session’s hours. */}
          {!isNew && ownId && <Slot name="outsideBooking.arrivalLine" bookingId={ownId} />}
          <ClientCard form={form} fiche={fiche} editable={editable} isNew={isNew} error={clientError} onClientChange={() => setClientError(null)} />
          <ParticipantsCard form={form} resource={resource} editable={editable && !(booking && booking.paid)} />
          <OptionsCard form={form} options={isNew ? form.proposedOptions : fiche.options} lines={isNew ? null : fiche.lines} summary={summary} editable={editable} />
          {!isNew && fiche && (
            <FinanceCard
              form={form}
              fiche={fiche}
              summary={summary}
              editable={editable}
              onRefresh={refreshTariffs}
              onSubmitMark={submitMark}
              onModifySettlement={modifySettlement}
              invoice={invoice}
              legacyPayment={legacyPayment ? { label: booking.payment.label, paidAt: booking.payment.paidAt, amount: Number(booking.totalPrice || 0) } : null}
              onTakeBackPayment={() => setConfirming('payment')}
              onTakeBackCheque={takeBackCheque}
            />
          )}
          <NotesCard form={form} />
        </Box>
      </FicheLayout>

      {unsavedDialog}
      <ConfirmDialog
        open={Boolean(confirming)}
        onClose={() => setConfirming(null)}
        onConfirm={() => {
          const what = confirming;
          setConfirming(null);
          if (what === 'delete') deleteBooking(mailOffered && notifyClient);
          else if (what === 'noshow') markNoShow();
          else takeBackPayment();
        }}
        details={confirming === 'delete' && mailOffered ? (
          <>
            <FormControlLabel
              control={<Checkbox checked={notifyClient} onChange={(event) => setNotifyClient(event.target.checked)} sx={{ p: 1.25 }} />}
              label="Prévenir le client par e-mail"
            />
            <Typography variant="body2" color="text.secondary" sx={{ ml: 4.5, overflowWrap: 'anywhere' }}>{booking.cancellationMail.to}</Typography>
          </>
        ) : null}
        title={{ delete: 'Supprimer la réservation ?', noshow: 'Client absent ?', payment: 'Retirer le paiement ?' }[confirming] || ''}
        message={{
          delete: 'La réservation quitte le planning.',
          noshow: 'Les lignes non payées sont annulées. Les paiements déjà pris restent enregistrés.',
          payment: `${formatCurrency(Number((booking && booking.totalPrice) || 0))} ne seront plus comptés comme encaissés.`,
        }[confirming] || ''}
        confirmLabel={{ delete: 'Supprimer', noshow: 'Confirmer', payment: 'Retirer' }[confirming] || 'Confirmer'}
        confirmColor={confirming === 'noshow' ? 'warning' : 'error'}
      />
      <ConfirmDialog
        open={heatingAsk}
        onClose={() => setHeatingAsk(false)}
        onConfirm={() => { confirmHeatingRef.current = true; setHeatingAsk(false); save(heatingAfterRef.current || undefined); }}
        title="Le bain est déjà en chauffe"
        message="Le déplacer quand même ?"
        confirmLabel="Déplacer quand même"
        confirmColor="warning"
      />
      <ConfirmDialog
        open={Boolean(refundAsk)}
        onClose={() => setRefundAsk(null)}
        onConfirm={() => { confirmRefundRef.current = true; setRefundAsk(null); save(); }}
        title="Une ligne déjà payée diminue"
        message={`${refundAsk ? refundAsk.message : ''} Un remboursement sera à faire. Enregistrer quand même ?`}
        confirmLabel="Enregistrer"
        confirmColor="warning"
      />
      {departureOpen && (
        <ResourceDepartureDialog
          open
          bookingId={ownId}
          onClose={() => setDepartureOpen(false)}
          onDone={() => { setDepartureOpen(false); refresh().catch(() => {}); showSuccess('Départ enregistré.'); }}
        />
      )}
      {arrivalOpen && (
        <ResourceArrivalDialog
          open
          bookingId={ownId}
          onClose={() => setArrivalOpen(false)}
          onDone={() => { setArrivalOpen(false); refresh().catch(() => {}); showSuccess('Arrivée enregistrée.'); }}
        />
      )}
    </Box>
  );
}

export default function OutsideBookingPage() {
  const { bookingId } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const from = getFromParam(searchParams);
  const isNew = !bookingId;
  const resourceParam = Number(searchParams.get('resource'));
  const [state, setState] = useState({ status: 'loading' });

  const load = useCallback(() => {
    setState({ status: 'loading' });
    if (isNew) {
      if (!(resourceParam > 0)) { setState({ status: 'error', message: 'Ressource introuvable.' }); return () => {}; }
      let current = true;
      api.getResources()
        .then((rows) => {
          if (!current) return;
          const raw = (rows || []).find((r) => Number(r.id) === resourceParam);
          setState(raw ? { status: 'ready', fiche: null, resource: normalizeResource(raw) } : { status: 'error', message: 'Ressource introuvable.' });
        })
        .catch((e) => { if (current) setState({ status: 'error', message: (e && e.message) || 'La ressource n’a pas pu être chargée.' }); });
      return () => { current = false; };
    }
    let current = true;
    api.getResourceBookingFiche(bookingId)
      .then((res) => { if (current) setState({ status: 'ready', fiche: res.fiche, resource: normalizeResource(res.fiche.resource) }); })
      .catch((e) => {
        if (current) setState({ status: 'error', message: e && e.status === 404 ? NOT_FOUND : ((e && e.message) || 'La fiche n’a pas pu être chargée.') });
      });
    return () => { current = false; };
  }, [isNew, bookingId, resourceParam]);
  useEffect(() => load(), [load]);

  // Right after a creation the route is the stored booking's while the state is still the new one's: the fiche is read before it is shown.
  if (state.status !== 'ready' || (!isNew && !state.fiche)) {
    return (
      <Box>
        <PageActionBar title={isNew ? 'Nouvelle séance' : 'Modifier la séance'} onBack={() => navigateBackWithFrom(navigate, from)} />
        <Box sx={{ p: { xs: 1.5, sm: 3 } }}>
          {state.status === 'error' ? <ErrorAlert message={state.message} onRetry={load} /> : <LoadingState />}
        </Box>
      </Box>
    );
  }
  const initial = isNew ? { date: searchParams.get('date') || undefined, time: searchParams.get('time') || '' } : null;
  return (
    <FicheScreen
      key={isNew ? 'new' : bookingId}
      fiche={state.fiche}
      resource={state.resource}
      initial={initial}
      isNew={isNew}
      bookingId={bookingId}
    />
  );
}
