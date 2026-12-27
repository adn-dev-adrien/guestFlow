/**
 * ResourceArrivalDialog — the arrival SAS of an outside client's session (specs/resources/outside-booking-fiche-page.md rules 31-35, specs/sas/outside-booking-sas.md rules 1-34, §6): the
 * stay arrival SAS's own wizard (SasWizardShell, SasStepBody, SasSettlementButtons, SasToggleList, SasRecapFrame) configured for a session. Steps, in order:
 * « Arrivée » (the intro, with the online-payment check), the pages other plugins contribute to `outsideBooking.arrival.steps` (guest-app: « QR Code de l’application « Mon bain » », shown only while its link is readable — specs/guest-app/guest-app-link-email.md rule 3), « Prestations » (the session line, its offered time, « Offrir », the options already on the visit), « Options » (the resource's « Options
 * proposées » as a toggle list, « Autre article », « Total options ») and « Récapitulatif — à percevoir » (lines, total, the one settlement summary: « CB », « Chèque », « Payé en liquide », « Pas maintenant », « En fin de séance », « Envoyer un lien de paiement » while owed, the invoice, « Note »).
 * One commit: « Valider et terminer » records the session, the extras, the payment and the arrival together, then asks the invoice; a refused invoice keeps the rest (invoicing rule 25).
 * « CB », « Chèque » and « Payé en liquide » settle the whole remaining amount with that tender; « Pas maintenant » leaves a reste.
 *
 * It renders `GET /:id/visit` and the quotes of the draft (`useVisitQuote`) and never prices, sums or splits VAT: the draft is only what the operator typed (extras, offered
 * time, the settlement chosen). Stored lines change through explicit actions (« Offrir », « Retirer »), a paid one asking the administrator's confirmation of the refund it owes.
 *
 * Whether the money on the books can be invoiced now is the server's `invoiceable` ({ ok, code, reason, silent }, admin only): « Créer la facture » iff `ok`, its `reason`
 * otherwise — unless `silent`, or while a draft or a payment is typed (the reason reads the stored visit).
 * At « CB » or « Chèque » the checkbox « Créer la facture dans Qonto » reads the same answer from the quote of the draft with the payment typed (loop t2 B2-7);
 * the block is drawn with the content, pending (checkbox disabled, same height) until that answer comes (loop t21 UI21-1).
 * Each line names its VAT rate (`line.vatRate`). An invoiced visit offers « Nouvelle vente » on its client (`newSale.client`, rule 24): the counter's dialog seeded with it.
 *
 * The lines an instrument paid in advance (`prepaidSections`, specs/gift-vouchers/gift-voucher-campaigns.md rule 36) sit in a section of « Prestations », titled and marked with the
 * instrument's own words, counted as paid by the server's recap; each can be marked « Non pris » (recorded, never refunded, so it asks a confirmation first).
 *
 * Props: open, bookingId, onClose, onDone (called after a successful commit), onOpenFiche (optional, opens the booking's fiche)
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, Stack, Typography, Divider,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import MeetingRoomIcon from '@mui/icons-material/MeetingRoom';
import RoomServiceIcon from '@mui/icons-material/RoomService';
import LocalOfferIcon from '@mui/icons-material/LocalOffer';
import FactCheckIcon from '@mui/icons-material/FactCheck';
import FlightLandIcon from '@mui/icons-material/FlightLand';
import AccessTimeIcon from '@mui/icons-material/AccessTime';
import PeopleIcon from '@mui/icons-material/People';
import {
  api, formatCents, LoadingState, ErrorAlert, ConfirmDialog, SuggestedArticlesStep, SalePaymentLink, StatusBadge, StandaloneSaleDialog,
  useSaleComponentsReady, FocusKeeper, useMoneyCommit, SasWizardShell, SasStepBody, SasSettlementButtons, SasToggleList, SasToggleRow, SasRecapFrame,
  useSlot, Contribution, chequeDateOf, isChequeDateRefusal, isChequeNumberRefusal,
} from '../sdk';
import OfferedTimeField from './OfferedTimeField';
import { paymentBody } from './BookingPaymentFields';
import { reportOf } from './sasSettlement';
import BookingInvoiceBlock from './BookingInvoiceBlock';
import useVisitQuote from './useVisitQuote';
import PeopleField from './PeopleField';

const TEXTS = Object.freeze({
  booked: 'Prestations réservées',
  proposed: 'Options proposées',
  otherArticles: 'Articles ajoutés',
  onVisit: 'Options sur la séance',
  notTaken: 'Non pris',
  notTakenAsk: (label) => `Marquer « ${label} » non pris ?`,
  notTakenHint: 'Jamais remboursé : l’élément réglé d’avance n’a pas été pris.',
  notTakenFailed: 'Marquage impossible.',
  invoice: 'Facture',
  total: 'Total',
  paid: 'Déjà payé',
  remaining: 'Reste à payer',
  optionsTotal: 'Total options',
  refund: (amount) => `${amount} à rembourser`,
  vat: (rate, amount) => `dont TVA ${rate} % : ${amount}`,
  nothingDue: 'Rien à encaisser.',
  settlement: 'Règlement de la séance',
  captions: {
    card: 'Encaissé par CB.',
    cheque: 'Réglé par chèque.',
    cash: 'Encaissé en caisse interne (hors comptabilité).',
    defer: 'La séance reste due (rien n’est encaissé).',
    end: 'Le complément d’arrivée sera réglé en fin de séance (rien n’est encaissé maintenant).',
  },
  later: 'Pas maintenant',
  atEnd: 'En fin de séance',
  linkAction: 'Envoyer un lien de paiement',
  linkWaiting: 'Lien envoyé — en attente du paiement',
  offer: 'Offrir',
  offered: 'Offert',
  vatRate: (rate) => `TVA ${rate} %`,
  newSale: 'Nouvelle vente',
  linkAfterSave: 'Enregistrer d’abord les articles ajoutés.',
  rowsAfterSave: 'Enregistrer d’abord les modifications.',
  refundTitle: 'Remboursement',
  refundAsk: 'Ligne payée : remboursement à confirmer.',
  refundAskAmount: (amount) => `Ligne payée : remboursement à confirmer. ${amount} à rembourser.`,
  refunded: 'Marquer remboursé',
  refundedAsk: 'Marquer comme remboursé ?',
  refundedFailed: 'Clôture impossible.',
  confirm: 'Confirmer',
  start: 'Commencer',
  next: 'Suivant',
  finish: 'Valider et terminer',
  makeInvoice: 'Créer la facture',
  invoiceQuoteFailed: 'Facture non vérifiée pour ce paiement.',
  close: 'Fermer',
  saving: 'Enregistrement…',
  notFound: 'Réservation introuvable.',
  saveFailed: 'Impossible d’enregistrer l’arrivée.',
  note: 'Note (optionnel)',
  noteSaveFailed: 'Arrivée enregistrée, mais la note n’a pas pu l’être.',
  outside: 'Hors séjour',
  checking: 'Vérification du paiement en ligne…',
  checkFound: (amount) => `Paiement en ligne reçu : ${amount}`,
  checkFailed: 'Paiement en ligne non vérifié',
  participants: (n) => `${n} participant${n > 1 ? 's' : ''}`,
});

const toMinutes = (t) => { const [h, m] = String(t || '0:0').split(':').map(Number); return h * 60 + (m || 0); };
const dayLabel = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const dayMonth = (iso) => (iso ? iso.split('-').reverse().slice(0, 2).join('/') : '');
const NO_REFUSALS = [];
const STATUS_TONE = { paid: 'success', due: 'warning', offered: 'neutral', cancelled: 'neutral' };

// `unknown` — the draft's quote failed (loop t23 S23-1): the stored line keeps its place, its amounts read « — ».
function SessionLine({ line, disabled, onOffer, busy, unknown = false }) {
  return (
    <Box sx={{ display: 'grid', gap: 0.75 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1.5, alignItems: 'baseline' }}>
        <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{line.label}</Typography>
        <Typography variant="body2" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
          {!unknown && line.offered && line.catalogueCents > 0 && <Box component="del" sx={{ color: 'text.secondary', fontWeight: 400, mr: 0.75 }}>{formatCents(line.catalogueCents)}</Box>}
          {unknown ? '—' : formatCents(line.totalCents)}
        </Typography>
      </Box>
      {(line.components || []).map((part) => (
        <Box key={part.key} sx={{ display: 'flex', justifyContent: 'space-between', gap: 1.5 }}>
          <Typography variant="body2" color="text.secondary" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>{[part.label, part.detail].filter(Boolean).join(' · ')}</Typography>
          <Typography variant="body2" color={part.amountCents < 0 ? 'success.main' : 'text.secondary'} sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
            {unknown ? '—' : (part.amountCents < 0 ? `−${formatCents(-part.amountCents)}` : formatCents(part.amountCents))}
          </Typography>
        </Box>
      ))}
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
        <StatusBadge status={STATUS_TONE[line.status] || 'neutral'} label={line.statusLabel} />
        {line.vatRate != null && <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>{TEXTS.vatRate(String(line.vatRate).replace('.', ','))}</Typography>}
        {!line.legacy && line.status !== 'cancelled' && (
          <Button size="small" variant={line.offered ? 'contained' : 'outlined'} aria-pressed={line.offered} disabled={disabled || busy} onClick={onOffer} sx={{ minHeight: 44, minWidth: 44, textTransform: 'none' }}>
            {line.offered ? TEXTS.offered : TEXTS.offer}
          </Button>
        )}
      </Box>
    </Box>
  );
}

function PrepaidSection({ section, lines, disabled, busyId, onNotTaken }) {
  return (
    <Box sx={{ display: 'grid', gap: 1 }}>
      <Typography variant="subtitle2">{section.title}</Typography>
      <Box component="ul" aria-label={section.title} sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: 1 }}>
        {lines.map((line) => (
          <Box component="li" key={line.ref} sx={{ border: 1, borderColor: 'divider', borderRadius: 1.5, p: 1.5, display: 'flex', gap: 1, justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
                {line.quantity > 1 ? `${line.quantity} × ` : ''}{line.label}
              </Typography>
              <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap', mt: 0.5 }}>
                <StatusBadge status={line.prepaid.notTaken ? 'neutral' : 'success'} label={line.prepaid.mark} />
              </Box>
            </Box>
            {line.kind !== 'session' && (
              <Button
                size="small"
                variant={line.prepaid.notTaken ? 'contained' : 'outlined'}
                aria-pressed={line.prepaid.notTaken}
                disabled={disabled || line.prepaid.notTaken || busyId === line.id}
                onClick={() => onNotTaken(line)}
                sx={{ minHeight: 44, minWidth: 44, textTransform: 'none' }}
              >
                {TEXTS.notTaken}
              </Button>
            )}
          </Box>
        ))}
      </Box>
    </Box>
  );
}

const STEP_META = {
  intro: { title: 'Arrivée', Icon: MeetingRoomIcon },
  booked: { title: 'Prestations', Icon: RoomServiceIcon },
  options: { title: 'Options', Icon: LocalOfferIcon },
  recap: { title: 'Récapitulatif', Icon: FactCheckIcon },
};

const dim = (on) => ({ opacity: on ? 0.6 : 1, transition: 'opacity 120ms' });

function IntroChip({ icon, label }) {
  return <Chip icon={icon} label={label} size="small" sx={{ height: 24, fontWeight: 700, color: 'common.white', bgcolor: 'warning.main', '& .MuiChip-icon': { color: 'common.white' } }} />;
}

export default function ResourceArrivalDialog({ open, bookingId, onClose, onDone, onOpenFiche }) {
  const theme = useTheme();
  const [visit, setVisit] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [slowCheck, setSlowCheck] = useState(false);
  const [stepKey, setStepKey] = useState('intro');
  const [offeredMinutes, setOfferedMinutes] = useState(0);
  const [sessionOffered, setSessionOffered] = useState(false);
  const [extras, setExtras] = useState([]);
  const [settle, setSettle] = useState('defer');
  // specs/payments/cheque-planned-bank-date.md rules 3-4 — the planned bank date under « Chèque » (null while untouched: today) and the server's refusal of it.
  const [chequeDate, setChequeDate] = useState(null);
  const [chequeRefusal, setChequeRefusal] = useState('');
  const [chequeNumber, setChequeNumber] = useState('');
  const [chequeNumberRefusal, setChequeNumberRefusal] = useState('');
  const [note, setNote] = useState('');
  const [invoiceChecked, setInvoiceChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyLine, setBusyLine] = useState(null);
  const [error, setError] = useState(null);
  const [invoiceOutcome, setInvoiceOutcome] = useState(null);
  const [refundAsk, setRefundAsk] = useState(null);
  const [obligationAsk, setObligationAsk] = useState(null);
  const [notTakenAsk, setNotTakenAsk] = useState(null);
  const [link, setLink] = useState({ busy: false, error: null, sentTo: null });
  const [newSaleOpen, setNewSaleOpen] = useState(false);
  // The sale blocks' code is fetched with the visit; the content shows once both are there, so nothing lands under it later (plugins-phase-1-sdk rule 54, loop t20 UI20-1).
  const salesReady = useSaleComponentsReady(open);
  // A plugin's read-only pages, right after « Arrivée » (specs/guest-app/guest-app-link-email.md rule 3): a contribution `{ key, title, Icon, load(bookingId), Component }` is shown only
  // while its `load` answered — the plugin's own server says whether the session has what the page shows; `Component` gets `bookingId` and what `load` returned as `data`.
  const pluginSteps = useSlot('outsideBooking.arrival.steps');
  const [pluginStepData, setPluginStepData] = useState({});

  const load = useCallback(() => {
    setLoadError(null);
    return api.getResourceVisit(bookingId).then((v) => {
      setVisit(v);
      setOfferedMinutes(Number(v.session.offeredMinutes || 0));
      setNote(v.booking.notes || '');
      return v;
    }).catch((e) => setLoadError(e.message || TEXTS.notFound));
  }, [bookingId]);
  useEffect(() => {
    if (!open || !bookingId) return;
    setVisit(null);
    setStepKey('intro');
    setSessionOffered(false);
    setExtras([]);
    setSettle('defer');
    setChequeDate(null);
    setChequeRefusal('');
    setChequeNumber('');
    setChequeNumberRefusal('');
    setInvoiceChecked(false);
    setError(null);
    setInvoiceOutcome(null);
    setLink({ busy: false, error: null, sentTo: null });
    // Rule 38 — a visit reopened with its complement deferred starts on « En fin de séance », so another choice can take it back.
    load().then((v) => { if (v && v.deferComplementToEnd) setSettle('end'); });
  }, [open, bookingId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Rule 32 — the visit's own GET asks the provider when an open link is unpaid; a slow answer is that check, said as such on the intro (a paid visit answers at once and says nothing).
  useEffect(() => {
    setSlowCheck(false);
    if (!open || visit || loadError) return undefined;
    const timer = setTimeout(() => setSlowCheck(true), 500);
    return () => clearTimeout(timer);
  }, [open, visit, loadError]);

  const booking = visit ? visit.booking : null;
  // What this caller may do now is the server's answer (`access`: the day window, the role, an invoiced or absent visit — rules 5, 7, 24, 27).
  const readOnly = Boolean(visit) && !visit.access.writable;
  const reception = Boolean(visit && visit.access.reception);
  const invoiced = Boolean(visit && visit.invoice && !visit.invoice.cancelled);

  // The server is asked only when the draft says something the loaded visit does not: an extra, the session offered, another offered time.
  // Rule 38 — the deferral the screen asks for against the stored one: « En fin de séance » chosen (with extras added, or already deferred) defers; any other choice takes it back.
  const deferWanted = settle === 'end' && (extras.length > 0 || Boolean(visit && visit.deferComplementToEnd));
  const deferChanged = Boolean(visit) && deferWanted !== Boolean(visit.deferComplementToEnd);
  const dirty = Boolean(visit) && !readOnly && (extras.length > 0 || sessionOffered || deferChanged || offeredMinutes !== Number(visit.session.offeredMinutes || 0));
  const draft = useMemo(() => (dirty ? {
    ...(visit.session.editable ? { offeredMinutes, sessionOffered } : {}),
    extras: extras.map(({ articleRef, quantity, offered }) => ({ articleRef, quantity, offered: Boolean(offered) })),
    // Rule 38 — « En fin de séance »: what the door adds is filed with the end of the session, one bucket, taken at the departure.
    ...(deferChanged ? { deferComplementToEnd: deferWanted } : {}),
  } : null), [dirty, visit, offeredMinutes, sessionOffered, extras, deferChanged, deferWanted]);
  const quote = useVisitQuote({ bookingId, draft, enabled: open, version: visit ? visit.document.version : 0 });
  const view = dirty ? (quote.visit || visit) : visit;
  // Loop t23 S23-1 — after a failed quote of the draft its amounts are unknown: the stored visit still gives the layout, but no total,
  // remainder or VAT of it is drawn and no payment can be chosen until a new answer (« Réessayer »).
  const amountsUnknown = dirty && quote.failed;
  const refusals = dirty ? quote.refusals : NO_REFUSALS;

  const sessionLines = view ? view.lines.filter((line) => line.kind === 'session') : [];
  const storedExtras = view ? view.lines.filter((line) => line.kind === 'extra' && !line.draft && !line.prepaid) : [];
  const prepaidSections = view ? (view.prepaidSections || []).map((section) => ({
    section, lines: view.lines.filter((line) => section.refs.includes(line.ref)),
  })) : [];
  // The draft entries the server did not refuse come back as draft lines, in the same order (a refused one is shown with its refusal and no figures).
  const draftLines = useMemo(() => {
    if (!view) return [];
    const refused = new Set(refusals.map((r) => r.field));
    const priced = view.lines.filter((line) => line.kind === 'extra' && line.draft);
    const accepted = extras.filter((entry) => !refused.has(entry.articleRef));
    if (priced.length !== accepted.length) return extras.map(() => null);
    let at = 0;
    return extras.map((entry) => (refused.has(entry.articleRef) ? null : priced[at++]));
  }, [view, extras, refusals]);

  const remainingCents = view && !amountsUnknown ? view.totals.remainingCents : 0;
  const payNow = !readOnly && (settle === 'card' || settle === 'cheque' || settle === 'cash') && remainingCents > 0;
  const planned = chequeDateOf(chequeDate);
  const payment = useMemo(() => (payNow ? reportOf(settle, remainingCents, planned, chequeNumber) : null), [payNow, settle, remainingCents, planned, chequeNumber]);
  const hasChanges = dirty || payNow;
  const quoteReady = !dirty || (!quote.refusal && refusals.length === 0);
  const qontoReady = Boolean(view && view.invoiceReady);
  // Loop t2 B2-7 (rule 54) — with a payment chosen, whether this commit could make the invoice is the server's answer for the payment typed.
  // Loop t24 — asked only for the payment against the remainder of the draft on screen: while a newer quote is on its way the pair (draft, payment) is stale and its
  // answer would be a false refusal drawn on the nominal path. Meanwhile the block is drawn pending (`invoiceAwaiting`, loop t25).
  const paymentTyped = !reception && payNow && payment.canSubmit && Boolean(paymentBody(payment));
  const draftCurrent = !dirty || quote.fresh;
  const paymentDraft = useMemo(
    () => (paymentTyped && draftCurrent && payment.dueCents === remainingCents ? { ...(draft || {}), payment: paymentBody(payment) } : null),
    [paymentTyped, draftCurrent, payment, remainingCents, draft],
  );
  const invoiceAwaiting = paymentTyped && !paymentDraft;
  // The invoice question waits (null) while the payment catches up with a new due: back on the same pair it reuses its answer.
  const invoiceQuote = useVisitQuote({
    bookingId, draft: paymentDraft, enabled: open, version: visit ? visit.document.version : 0, reuseOnReenable: true,
  });
  // Loop t3 UI3-4/UI3-5 — no caption ↔ checkbox flip per keystroke: the pending block keeps the place of the answer (loop t21 `reserve`); the commit
  // still waits for the answer to the payment chosen (the commit gate below). « Caisse interne » and any other refusal are the server's words too.
  const draftAnswerFailed = Boolean(quote.refusal || quote.error);
  // Loop t25 — while the payment waits (`invoiceAwaiting`) or its answer is on its way, no answer is current for it: the block is drawn
  // pending (checkbox disabled, as ticked as the operator left it, at the reserved height) instead of an older payment's answer.
  const invoiceAnswer = paymentDraft && invoiceQuote.fresh && invoiceQuote.visit ? invoiceQuote.visit.invoiceable || null : null;
  const invoiceOffered = Boolean(invoiceAnswer && invoiceAnswer.ok);
  const draftInternalCash = Boolean(invoiceAnswer && invoiceAnswer.code === 'INTERNAL_CASH');
  const draftRefusal = invoiceAnswer && !invoiceAnswer.ok && !invoiceAnswer.silent && !draftInternalCash ? invoiceAnswer.reason : null;
  // Loop t21 UI21-1 — the block is drawn with the content whenever a card payment can invoice, in a pending state of the offered block's height until the server
  // answers for the payment chosen; the answer then fills it, and every outcome keeps that height (`reserve`): a refusal's caption, « Caisse interne », and a
  // `silent` answer, which shows nothing (UI3-5) — its section is hidden in place.
  const invoiceSilenced = Boolean(invoiceAnswer && !invoiceAnswer.ok && invoiceAnswer.silent);
  const invoicePending = !reception && payNow && qontoReady && !invoiceAnswer && (!payment || Boolean(paymentDraft) || invoiceAwaiting);
  const invoiceAsked = !reception && payNow && qontoReady;
  // Money already on the books, invoiceable now: the server's `invoiceable` (invoicing rules 13, 44; loop t1 UI-10 / AV-11). It reads the stored visit, so a draft waits for its save.
  const invoiceable = visit && !reception ? visit.invoiceable : null;
  const invoiceStored = !dirty && Boolean(invoiceable && invoiceable.ok);
  // Loop t2 UI2-5 — the reason is the STORED visit's: it is shown only while nothing is typed (no draft, no payment being taken, whose save answers
  // its own invoice), and never for a refusal the server marks `silent` (no Qonto, nothing to invoice, no payment yet).
  const invoiceReason = !invoiced && !invoiceOutcome && !hasChanges && invoiceable && !invoiceable.ok && !invoiceable.silent ? invoiceable.reason : null;
  const wantsInvoice = invoiceOffered && invoiceChecked && qontoReady;
  const commitMode = !invoiceOutcome && (!booking || !booking.arrived || hasChanges);
  const closesOnly = !commitMode && !invoiceOutcome && !invoiceStored;
  // The invoice question is answered before the commit, so the checkbox the operator sees is the one the commit carries. The money-dialog
  // contract (plugins-phase-1-sdk rule 58): every answer judged by the draft it was for — the visit's quote, the invoice question of the payment chosen.
  const gate = useMoneyCommit({
    previews: [...(dirty ? [quote] : []), ...(payNow && paymentDraft ? [invoiceQuote] : [])],
    dueCents: remainingCents,
    tenders: payment,
    splitting: payNow,
    questions: [quoteReady, !(payNow && invoiceAwaiting)],
  });
  const paymentNow = payNow ? gate.tendersNow : null;
  const canValidate = Boolean(visit) && !busy && (closesOnly || Boolean(invoiceOutcome) || (commitMode ? gate.ready : invoiceStored));
  const noteChanged = Boolean(visit) && !reception && note !== (visit.booking.notes || '');

  const adopt = (next) => { setVisit(next); setOfferedMinutes(Number(next.session.offeredMinutes || 0)); };
  const chooseSettle = (next) => { setSettle(next || 'defer'); setInvoiceChecked(next === 'card' || next === 'cheque'); };

  // `issue` — the invoice block's « Créer la facture »: the explicit choice of an invoice for money already taken (invoicing rule 45).
  async function validate({ issue = false } = {}) {
    if (!canValidate || (payNow && commitMode && paymentNow && paymentNow.live && !paymentNow.live())) return;
    setBusy(true);
    setError(null);
    setChequeRefusal(''); setChequeNumberRefusal('');
    try {
      if (invoiceOutcome || (!commitMode && invoiceStored)) {
        await api.issueResourceBookingInvoice(booking.id);
        setInvoiceOutcome(null);
        onDone();
        return;
      }
      if (noteChanged) await api.updateResourceBooking(booking.id, { notes: note });
      const res = await api.commitResourceVisit(booking.id, {
        ...draft,
        acceptedTotalCents: view.totals.totalCents,
        ...(visit.document.id ? { version: visit.document.version } : {}),
        payment: payNow ? paymentBody(paymentNow) : null,
        invoice: wantsInvoice || (issue && invoiceStored),
      });
      adopt(res.visit);
      setExtras([]);
      setSessionOffered(false);
      if (res.invoice && !res.invoice.ok) {
        setInvoiceOutcome({ code: res.invoice.code, message: res.invoice.error });
        return;
      }
      onDone();
    } catch (e) {
      if (invoiceOutcome) setInvoiceOutcome({ code: e.code || null, message: e.message });
      else if (isChequeDateRefusal(e)) setChequeRefusal(e.message);
      else if (isChequeNumberRefusal(e)) setChequeNumberRefusal(e.message);
      else setError(e.message || TEXTS.saveFailed);
    } finally {
      setBusy(false);
    }
  }

  const attachWith = async (body) => {
    setBusy(true);
    setError(null);
    try { setVisit({ ...visit, booking: await api.attachResourceBookingInvoice(booking.id, body) }); } catch (e) { setError(e.message || 'Pièce non jointe.'); } finally { setBusy(false); }
  };

  // An explicit action on a line already stored (rules 13, 23, 25): the answer is the new visit.
  async function changeLine(line, body) {
    setBusyLine(line.id);
    setError(null);
    try {
      const res = await api.patchResourceVisitLine(booking.id, line.id, { ...body, version: visit.document.version });
      adopt(res.visit);
    } catch (e) {
      if (e.code === 'LINE_PAID' && !reception) setRefundAsk({ line, body, refundCents: Number(e.refundCents) || 0 });
      else setError(e.message);
    } finally {
      setBusyLine(null);
    }
  }

  // Rules 15, 36 — « Non pris » is a record the server cannot undo: asked once, the answer is the new visit.
  async function markNotTaken(line) {
    setBusyLine(line.id);
    setError(null);
    try {
      const res = await api.markResourceVisitLineNotTaken(booking.id, line.id);
      adopt(res.visit);
    } catch (e) {
      setError(e.message || TEXTS.notTakenFailed);
    } finally {
      setBusyLine(null);
    }
  }

  // Rule 41 (V-4) — « Marquer remboursé » closes an open obligation of the document; the visit is read again.
  async function closeObligation(row) {
    setBusy(true);
    setError(null);
    try {
      await api.closeStandaloneSaleObligation(visit.document.id, row.id, 'settled');
      await load();
    } catch (e) {
      setError(e.message || TEXTS.refundedFailed);
    } finally {
      setBusy(false);
    }
  }

  const search = useCallback((q) => api.searchResourceVisitArticles(bookingId, q).then((res) => res.groups || []), [bookingId]);
  const addExtra = (article) => setExtras((prev) => {
    const at = prev.findIndex((entry) => entry.articleRef === article.articleRef && !entry.offered);
    if (at < 0) return [...prev, { articleRef: article.articleRef, label: article.label, max: article.max, quantity: 1, offered: false }];
    return prev.map((entry, i) => (i === at ? { ...entry, quantity: entry.quantity + 1 } : entry));
  });

  async function linkAction(work) {
    setLink((state) => ({ ...state, busy: true, error: null }));
    try {
      const res = await work();
      if (res && res.visit) adopt(res.visit);
      setLink((state) => ({ ...state, busy: false, sentTo: res && res.recipientEmail ? res.recipientEmail : null }));
      // « Lien envoyé — en attente du paiement »: the operator goes on as with « Pas maintenant ».
      if (res && res.recipientEmail) chooseSettle('defer');
    } catch (e) {
      setLink((state) => ({ ...state, busy: false, error: e.message }));
    }
  }

  const maxOffered = booking ? toMinutes(booking.endTime) - toMinutes(booking.startTime) : 0;
  const offerRefusal = refusals.find((r) => r.field === 'offeredMinutes');

  const linkBlock = view && (
    <SalePaymentLink
      link={view.paymentLink}
      busy={link.busy}
      error={link.error}
      sentTo={link.sentTo}
      disabled={dirty}
      actionLabel={TEXTS.linkAction}
      waitingNote={TEXTS.linkWaiting}
      hint={dirty && view.paymentLink && view.paymentLink.available ? (extras.length > 0 ? TEXTS.linkAfterSave : TEXTS.rowsAfterSave) : null}
      emailTypable={false}
      onMint={() => linkAction(() => api.mintVisitPaymentLink(booking.id))}
      onSendEmail={(openLink) => linkAction(() => api.emailVisitPaymentLink(booking.id, openLink.id))}
      onWithdraw={(openLink) => linkAction(() => api.withdrawVisitPaymentLink(booking.id, openLink.id))}
    />
  );

  const stepId = (step) => `${step.pluginId}:${step.key}`;
  const pluginStepKeys = pluginSteps.map(stepId).join(',');
  // « Commencer » waits for every probe: a plugin step that answers after the operator left the intro would jump into the list under their feet.
  const [probed, setProbed] = useState(false);
  useEffect(() => {
    setPluginStepData({});
    setProbed(false);
    if (!open || !bookingId) return undefined;
    let cancelled = false;
    Promise.all(pluginSteps.map((step) => Promise.resolve().then(() => step.load(bookingId))
      .then((data) => { if (!cancelled) setPluginStepData((prev) => ({ ...prev, [stepId(step)]: data })); })
      .catch(() => {}))).then(() => { if (!cancelled) setProbed(true); });
    return () => { cancelled = true; };
  }, [open, bookingId, pluginStepKeys]); // eslint-disable-line react-hooks/exhaustive-deps
  const shownPluginSteps = pluginSteps.filter((step) => pluginStepData[stepId(step)] !== undefined);
  const probing = pluginSteps.length > 0 && !probed;

  // One settlement summary: the recap. What the session owes is settled there, never on a page of its own.
  const activeKeys = useMemo(
    () => ['intro', ...shownPluginSteps.map(stepId), 'booked', ...(readOnly ? [] : ['options']), 'recap'],
    [readOnly, shownPluginSteps.map(stepId).join(',')], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const current = activeKeys.includes(stepKey) ? stepKey : activeKeys[activeKeys.length - 1];
  const at = activeKeys.indexOf(current);
  const goNext = () => setStepKey(activeKeys[Math.min(at + 1, activeKeys.length - 1)]);
  const goBack = () => setStepKey(activeKeys[Math.max(at - 1, 0)]);
  const pluginStep = shownPluginSteps.find((step) => stepId(step) === current) || null;
  const meta = pluginStep ? { title: pluginStep.title, Icon: pluginStep.Icon } : STEP_META[current];
  const modeColor = theme.palette.warning.main;

  const settlement = (disabled) => (
    <SasSettlementButtons
      value={settle}
      onChange={chooseSettle}
      cheque={{ value: chequeDate, onChange: setChequeDate, error: chequeRefusal, number: chequeNumber, onNumberChange: setChequeNumber, numberError: chequeNumberRefusal }}
      showDefer
      deferLabel={TEXTS.later}
      showEnd={extras.length > 0 || Boolean(view && view.deferComplementToEnd)}
      endLabel={TEXTS.atEnd}
      disabled={disabled}
    >
      {linkBlock}
    </SasSettlementButtons>
  );

  function renderIntro() {
    if (loadError) return <ErrorAlert message={loadError} onRetry={load} />;
    if (!visit) {
      return (
        <Stack spacing={1} sx={{ alignItems: 'center' }}>
          <LoadingState />
          {slowCheck && <Typography variant="body2" color="text.secondary" role="status">{TEXTS.checking}</Typography>}
        </Stack>
      );
    }
    const check = visit.onlineCheck || {};
    const people = Number(booking.people) || 0;
    return (
      <Stack spacing={1.5}>
        <Typography variant="sectionHeader" sx={{ textAlign: 'center' }}>{booking.resourceName || 'Ressource'}</Typography>
        <Typography variant="pageTitle" component="p" sx={{ textAlign: 'center', color: 'primary.main', fontSize: '1.6rem', lineHeight: 1.15, overflowWrap: 'anywhere' }}>{booking.displayName}</Typography>
        <Box sx={{ display: 'flex', justifyContent: 'center' }}><StatusBadge status="neutral" label={TEXTS.outside} /></Box>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap', rowGap: 0.75 }}>
          <IntroChip icon={<FlightLandIcon sx={{ fontSize: 16 }} />} label="ARRIVÉE" />
          <Typography variant="body1" sx={{ fontWeight: 600 }}>{dayLabel(booking.date)}</Typography>
          <IntroChip icon={<AccessTimeIcon sx={{ fontSize: 14 }} />} label={`${booking.startTime}–${booking.endTime}`} />
        </Stack>
        {people > 0 && (
          <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
            <PeopleIcon sx={{ fontSize: 20, color: 'text.secondary' }} />
            <Typography variant="body1">{TEXTS.participants(people)}</Typography>
          </Stack>
        )}
        {check.found && <Alert severity="success">{TEXTS.checkFound(formatCents(visit.totals.paidCents))}</Alert>}
        {check.failed && <Alert severity="warning">{TEXTS.checkFailed}</Alert>}
      </Stack>
    );
  }

  function renderBooked() {
    return (
      <Stack spacing={2}>
        {readOnly && <Alert severity="info">{visit.access.reason}</Alert>}
        <Box sx={{ display: 'grid', gap: 1 }}>
          <Typography variant="subtitle2">{TEXTS.booked}</Typography>
          {/* Rule 24 of specs/resources/per-person-equipment.md — the people move the equipment line; the server's refusal stays under the field. */}
          {booking.equipment && <PeopleField bookingId={booking.id} people={booking.people} onSaved={load} disabled={readOnly || busy} />}
          <Box sx={{ border: 1, borderColor: offerRefusal ? 'error.main' : 'divider', borderRadius: 1.5, p: 1.5, display: 'grid', gap: 1.5, ...dim(dirty && quote.pending) }}>
            {sessionLines.map((line) => (
              <SessionLine
                key={line.ref || 'session'}
                line={line}
                disabled={readOnly}
                busy={busyLine != null && busyLine === line.id}
                unknown={amountsUnknown}
                onOffer={() => (line.draft ? setSessionOffered((v) => !v) : changeLine(line, { offered: !line.offered }))}
              />
            ))}
            {visit.session.editable && !readOnly && (
              <OfferedTimeField value={offeredMinutes} max={maxOffered} onChange={setOfferedMinutes} refusal={offerRefusal ? offerRefusal.error : null} />
            )}
          </Box>
        </Box>
        {prepaidSections.map(({ section, lines }) => (
          <PrepaidSection key={section.source} section={section} lines={lines} disabled={readOnly || dirty} busyId={busyLine} onNotTaken={setNotTakenAsk} />
        ))}
        {storedExtras.length > 0 && (
          <SuggestedArticlesStep
            title={TEXTS.onVisit}
            storedLines={storedExtras}
            storedGroups={view.groups || []}
            pending={dirty && quote.pending}
            disabled={readOnly}
            busyId={busyLine}
            showVatRate
            onStoredOffer={(line, offered) => changeLine(line, { offered })}
            onStoredRemove={(line) => changeLine(line, { remove: true })}
          />
        )}
      </Stack>
    );
  }

  function renderOptions() {
    const entryOf = (suggestion) => extras.findIndex((entry) => entry.articleRef === suggestion.articleRef && !entry.offered);
    const storedOf = (suggestion) => storedExtras.some((line) => line.articleKey === suggestion.articleRef && line.status !== 'cancelled');
    return (
      <Stack spacing={2}>
        {view.suggestions.length > 0 && (
          <Box sx={{ display: 'grid', gap: 1 }}>
            <Typography variant="subtitle2">{TEXTS.proposed}</Typography>
            <SasToggleList>
              {view.suggestions.map((suggestion) => (
                <SasToggleRow
                  key={suggestion.articleRef}
                  title={suggestion.label}
                  caption={formatCents(suggestion.unitCents)}
                  checked={entryOf(suggestion) >= 0 || storedOf(suggestion)}
                  disabled={readOnly || storedOf(suggestion)}
                  onChange={(on) => (on ? addExtra(suggestion) : setExtras((prev) => prev.filter((_, i) => i !== entryOf(suggestion))))}
                />
              ))}
              <Typography variant="body2" sx={{ fontWeight: 700, pt: 1, fontVariantNumeric: 'tabular-nums', ...dim(dirty && quote.pending) }}>
                {TEXTS.optionsTotal} : {amountsUnknown ? '—' : formatCents(view.totals.optionsCents)}
              </Typography>
            </SasToggleList>
          </Box>
        )}
        <SuggestedArticlesStep
          title={TEXTS.otherArticles}
          search={readOnly ? null : search}
          draft={extras}
          draftLines={draftLines}
          refusals={refusals}
          pending={dirty && quote.pending}
          disabled={readOnly}
          showVatRate
          onAdd={addExtra}
          onDraftChange={(index, patch) => setExtras((prev) => prev.map((entry, i) => (i === index ? { ...entry, ...patch } : entry)))}
          onDraftRemove={(index) => setExtras((prev) => prev.filter((_, i) => i !== index))}
        />
      </Stack>
    );
  }

  function renderRecap() {
    const shownLines = view.lines.filter((line) => line.status !== 'cancelled');
    return (
      <SasRecapFrame
        title="Récapitulatif — à percevoir"
        noteLabel={TEXTS.note}
        noteValue={note}
        onNoteChange={reception ? null : setNote}
      >
        {readOnly && <Alert severity="info">{visit.access.reason}</Alert>}
        <Box sx={{ display: 'grid', gap: 0.75, ...dim(dirty && quote.pending) }}>
          {shownLines.map((line) => (
            <Box key={line.ref || line.id} sx={{ display: 'flex', justifyContent: 'space-between', gap: 1.5, alignItems: 'baseline' }}>
              <Typography variant="body2" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                {line.label}
                {line.vatRate != null && <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 0.75 }}>{TEXTS.vatRate(String(line.vatRate).replace('.', ','))}</Typography>}
              </Typography>
              <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                {!amountsUnknown && line.offered && line.catalogueCents > 0 && <Box component="del" sx={{ color: 'text.secondary', mr: 0.75 }}>{formatCents(line.catalogueCents)}</Box>}
                {amountsUnknown ? '—' : formatCents(line.totalCents)}
              </Typography>
            </Box>
          ))}
        </Box>
        <Divider />
        <Box sx={{ display: 'grid', gap: 0.75, ...dim(dirty && quote.pending) }}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
            <Typography variant="body2">{TEXTS.total}</Typography>
            <Typography variant="body2" sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{amountsUnknown ? '—' : formatCents(view.totals.totalCents)}</Typography>
          </Box>
          {view.totals.paidCents > 0 && (
            <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
              <Typography variant="body2">{TEXTS.paid}</Typography>
              <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>{formatCents(view.totals.paidCents)}</Typography>
            </Box>
          )}
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <Typography variant="body1" sx={{ fontWeight: 700 }}>{TEXTS.remaining}</Typography>
            <Typography data-testid="remaining" sx={{ fontFamily: (t) => t.typography.pageTitle?.fontFamily, fontWeight: 700, fontSize: '1.6rem', fontVariantNumeric: 'tabular-nums' }}>{amountsUnknown ? '—' : formatCents(view.totals.remainingCents)}</Typography>
          </Box>
          {/* Loop t22 UI22-2 — the rates sit side by side on one line: an article of another rate adds its VAT beside the first one instead of a row that would push the payment down. */}
          <Box sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 1.5 }}>
            {(amountsUnknown ? [] : view.vatByRate || []).filter((row) => row.vatCents > 0).map((row) => (
              <Typography key={row.rate} variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{TEXTS.vat(String(row.rate).replace('.', ','), formatCents(row.vatCents))}</Typography>
            ))}
          </Box>
          {(view.refundObligations || []).map((row) => (
            <Alert
              key={row.id}
              severity="warning"
              action={<Button color="inherit" size="small" disabled={busy || dirty} aria-describedby={`obligation-${row.id}`} onClick={() => setObligationAsk(row)} sx={{ minHeight: 44, textTransform: 'none' }}>{TEXTS.refunded}</Button>}
            >
              <span id={`obligation-${row.id}`}>{row.label}{row.detail ? ` · ${row.detail}` : ''}</span>
            </Alert>
          ))}
          {dirty && (view.refundObligations || []).length > 0 && <Typography variant="caption" color="text.secondary">{TEXTS.rowsAfterSave}</Typography>}
          {view.totals.refundUnheldCents > 0 && <Alert severity="warning">{TEXTS.refund(formatCents(view.totals.refundUnheldCents))}</Alert>}
        </Box>

        {!readOnly && (
          <Box sx={{ display: 'grid', gap: 1 }}>
            {amountsUnknown ? (
              <Typography variant="caption" color="text.secondary">—</Typography>
            ) : remainingCents <= 0 ? (
              <Typography variant="caption" color="text.secondary">{TEXTS.nothingDue}</Typography>
            ) : (
              <>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{TEXTS.settlement}</Typography>
                {settlement(false)}
                <Typography variant="body2" color="text.secondary">{TEXTS.captions[settle] || TEXTS.captions.defer}</Typography>
              </>
            )}
          </Box>
        )}

        {(readOnly || remainingCents <= 0) && !amountsUnknown && !reception && view.paymentLink && view.paymentLink.open && linkBlock}

        {!reception && invoiceReason && (
          <Box sx={{ display: 'grid', gap: 1 }}>
            <Typography variant="subtitle2">{TEXTS.invoice}</Typography>
            <Typography variant="caption" color="text.secondary">{invoiceReason}</Typography>
          </Box>
        )}
        {!reception && !invoiceReason && (invoiceAsked || invoiceOffered || invoiced || invoiceOutcome || invoiceStored || draftInternalCash || draftRefusal) && (
          <Box sx={{ display: 'grid', gap: 1, ...(invoiceSilenced ? { visibility: 'hidden' } : {}) }} aria-hidden={invoiceSilenced || undefined} data-testid="invoice-section">
            <Typography variant="subtitle2">{TEXTS.invoice}</Typography>
            {invoiceOutcome && <Alert severity="error">{invoiceOutcome.message}</Alert>}
            <BookingInvoiceBlock
              booking={booking}
              qontoReady={qontoReady}
              offered={invoiceOffered || Boolean(invoiceOutcome) || invoiceStored}
              checked={invoiceChecked || invoiceStored || Boolean(invoiceOutcome) || (invoicePending && !payment)}
              onCheck={setInvoiceChecked}
              internalCash={draftInternalCash || Boolean(booking.payment && !booking.payment.onTheBooks)}
              reason={draftRefusal}
              pending={invoicePending}
              reserve={invoiceAsked}
              cardDay={dayMonth((booking.payment && booking.payment.paidAt) || (payment && payment.paidAt))}
              onIssue={() => validate({ issue: true })}
              onAttach={() => attachWith({})}
              onPickTransaction={(transactionId) => attachWith({ transactionId })}
              busy={busy}
            />
          </Box>
        )}
        {visit.newSale && salesReady && (
          <Button variant="outlined" onClick={() => setNewSaleOpen(true)} sx={{ minHeight: 44, alignSelf: 'flex-start', textTransform: 'none' }}>{TEXTS.newSale}</Button>
        )}
      </SasRecapFrame>
    );
  }

  function renderPluginStep(step) {
    const { Component } = step;
    return (
      <Contribution pluginId={step.pluginId}>
        <Component bookingId={bookingId} data={pluginStepData[stepId(step)]} />
      </Contribution>
    );
  }

  function renderBody() {
    if (!visit && !loadError) return <SasStepBody color={modeColor}>{renderIntro()}</SasStepBody>;
    if (loadError) return <SasStepBody color={modeColor}>{renderIntro()}</SasStepBody>;
    // Plugins-phase-1-sdk rule 54 — the content shows once the sale blocks' code is there, the intro included: nothing lands under it later.
    if (!salesReady) return <Box data-testid="sas-step-loading"><LoadingState /></Box>;
    if (current === 'intro') return <SasStepBody color={modeColor}>{renderIntro()}</SasStepBody>;
    const content = pluginStep ? renderPluginStep(pluginStep) : { booked: renderBooked, options: renderOptions, recap: renderRecap }[current]();
    return (
      <SasStepBody Icon={meta.Icon} color={modeColor}>
        {/* Loop t22 UI22-1 — an answer that removes or hides the control holding the focus (the « Facture » address on a refusal, its whole section on a silent one) leaves
            the focus in the dialog, on the nearest region still drawn. */}
        <FocusKeeper sx={{ display: 'grid', gap: 2 }}>
          {content}
          {quote.refusal && <Alert severity="error">{quote.refusal}</Alert>}
          {quote.error && <ErrorAlert message={quote.error.message} onRetry={() => { quote.retry(); if (paymentDraft) invoiceQuote.retry(); }} />}
          {/* Loop t4 UI4-3 — the payment request carries the draft: its refusal or failure is shown once, by the draft's own answer. */}
          {paymentDraft && !draftAnswerFailed && invoiceQuote.refusal && <Alert severity="error">{invoiceQuote.refusal}</Alert>}
          {paymentDraft && !draftAnswerFailed && invoiceQuote.error && <ErrorAlert message={TEXTS.invoiceQuoteFailed} onRetry={invoiceQuote.retry} />}
        </FocusKeeper>
      </SasStepBody>
    );
  }

  function renderActions() {
    if (loadError) return <Button variant="contained" onClick={onClose}>{TEXTS.close}</Button>;
    if (!visit || !salesReady) return null;
    if (current === 'intro') return <Button variant="contained" onClick={goNext} disabled={probing} aria-busy={probing || undefined}>{TEXTS.start}</Button>;
    if (current !== 'recap') return <Button variant="contained" onClick={goNext}>{TEXTS.next}</Button>;
    const label = busy ? TEXTS.saving : (invoiceOutcome ? TEXTS.makeInvoice : (commitMode ? TEXTS.finish : (invoiceStored ? TEXTS.makeInvoice : TEXTS.close)));
    return (
      <Button variant="contained" onClick={closesOnly || readOnly ? onClose : () => validate()} disabled={!salesReady || (!canValidate && !readOnly)}>
        {readOnly && !busy ? TEXTS.close : label}
      </Button>
    );
  }

  return (
    <SasWizardShell
      open={open}
      onClose={onClose}
      closing={busy}
      color={modeColor}
      Icon={meta.Icon}
      title={meta.title}
      stepKey={current}
      subtitle={booking ? `${booking.displayName} · ${booking.resourceName || 'Ressource'}` : null}
      onFiche={onOpenFiche && booking ? () => onOpenFiche(booking.id) : null}
      onBack={at > 0 ? goBack : null}
      showProgress
      progress={{ number: at + 1, total: activeKeys.length }}
      actions={renderActions()}
      error={error}
      extras={(
        <>
          {visit && visit.newSale && (
            <StandaloneSaleDialog open={newSaleOpen} client={visit.newSale.client} onClose={() => setNewSaleOpen(false)} onSold={() => {}} />
          )}
          <ConfirmDialog
            open={Boolean(refundAsk)}
            title={TEXTS.refundTitle}
            message={refundAsk && refundAsk.refundCents > 0 ? TEXTS.refundAskAmount(formatCents(refundAsk.refundCents)) : TEXTS.refundAsk}
            confirmLabel={TEXTS.confirm}
            onClose={() => setRefundAsk(null)}
            onConfirm={() => { const ask = refundAsk; setRefundAsk(null); changeLine(ask.line, { ...ask.body, confirmRefund: true }); }}
          />
          <ConfirmDialog
            open={Boolean(notTakenAsk)}
            title={TEXTS.notTaken}
            message={notTakenAsk ? `${TEXTS.notTakenAsk(notTakenAsk.label)} ${TEXTS.notTakenHint}` : ''}
            confirmLabel={TEXTS.confirm}
            confirmColor="primary"
            onClose={() => setNotTakenAsk(null)}
            onConfirm={() => { const line = notTakenAsk; setNotTakenAsk(null); markNotTaken(line); }}
          />
          <ConfirmDialog
            open={Boolean(obligationAsk)}
            title={TEXTS.refundedAsk}
            message={obligationAsk ? [obligationAsk.label, obligationAsk.detail].filter(Boolean).join(' · ') : ''}
            confirmLabel={TEXTS.refunded}
            confirmColor="primary"
            onClose={() => setObligationAsk(null)}
            onConfirm={() => { const row = obligationAsk; setObligationAsk(null); closeObligation(row); }}
          />
        </>
      )}
    >
      {renderBody()}
    </SasWizardShell>
  );
}
