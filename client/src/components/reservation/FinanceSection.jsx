import React, { useCallback, useEffect, useState } from 'react';
import { Box, Card, CardContent, Typography, Stack, Divider, TextField, Button, Switch, FormControlLabel, Tooltip, IconButton, MenuItem, ToggleButton, ToggleButtonGroup } from '@mui/material';
import { DISCOUNT_TARGETS } from '../../constants/extraSale';
import { reservationsApi } from '../../services/reservationsApi';
import ArithmeticTextField from '../ArithmeticTextField';
import { AMOUNT_FIELD_SX } from '../../utils/amountFieldSx';
import DateField from '../DateField';
import MidStayNoteDialog, { saveRefused } from './MidStayNoteDialog';
import MidStayNoteRow from './MidStayNoteRow';
import { createPortal } from 'react-dom';
import RefundDialog from './RefundDialog';
import TenderLines, { tendersForDue } from '../TenderLines';
import FocusKeeper from '../FocusKeeper';
import { CHEQUE_TEXTS, TENDER_TEXTS } from '../../constants/tenderMethods';
import ChequeDateField from '../ChequeDateField';
import { chequeDateOf, chequeTender, isChequeDateRefusal, isChequeNumberRefusal } from '../../utils/chequeDate';
import PlatformStatementEditor from './PlatformStatementEditor';
import PlatformPenaltyDialog from './PlatformPenaltyDialog';
import DeleteIcon from '@mui/icons-material/Delete';
import AdjustedPriceBlock from '../fiche/AdjustedPriceBlock';
import PaymentLedger from '../fiche/PaymentLedger';
import usePaymentLedgerPanels from '../../hooks/usePaymentLedgerPanels';
import InstallmentPlanCard from './InstallmentPlanCard';
import FoldToggle from '../FoldToggle';
import { OfferButton } from '../fiche/SummaryRows';
import QuoteSettlementBlock from './QuoteSettlementBlock';
import { BankScheduleSummary } from './BankTranches';
import { useAppDialogs, useToast } from '../DialogProvider';
import { useReservationForm } from './ReservationFormContext';
import FieldNote from '../FieldNote';
import { formatCurrency, displayDate } from '../../utils/formatters';
import { complementDeferralAccess } from '../../utils/complementDeferralAccess';
import { localIsoToday } from '../../utils/isoDay';

// The end-of-stay complement breakdown is stored as a JSON array string ([{ label, amount }]) by the
// departure SAS. Parse defensively for read-only display (accepts an already-parsed array too).
function parseEndOfStayDetail(detail) {
  if (!detail) return [];
  if (Array.isArray(detail)) return detail;
  try {
    const parsed = JSON.parse(detail);
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

/**
 * ArrivalPaymentCard — le paiement unique de l'arrivée, détaillé
 * (specs/sas/arrival-payment-detail-and-adjustment.md §3.1-§3.2).
 *
 * Le groupe dit QUELS SEAUX une même collecte a couverts ; cette carte dit ce que le client a payé :
 * les nuits, le linge, le repas, la taxe de séjour, puis le total. Les lignes viennent du serveur
 * telles quelles — leur ordre, leurs libellés et leurs montants sont sa décision, pas la nôtre.
 *
 * Le champ « Total encaissé » porte le seul geste éditable du bloc : en dessous du calcul, l'écart
 * devient une « Réduction accordée » imputée sur l'hébergement ; au-dessus, un « Pourboire ». Le
 * serveur dérive et borne les deux ; ici on ne fait que transmettre le montant saisi.
 *
 * Props : `payment` (la charge utile `arrivalPayment`), `busy`, `error`, `readOnly`,
 * `onCommitTotal(value)` et `onUndo()`.
 */
function ArrivalPaymentCard({ payment, busy, error, readOnly, onCommitTotal, onUndo }) {
  const lines = payment.lines || [];
  const reduction = Number(payment.reduction || 0);
  const tip = Number(payment.tip || 0);
  const adjusted = reduction > 0 || tip > 0;
  const bucketsTotal = Number(payment.bucketsTotal ?? payment.total);
  const accommodation = Number(payment.accommodation || 0);
  // Le plancher est atteint quand la réduction a mangé tout l'hébergement : le dire, plutôt que de
  // laisser l'opérateur croire que sa saisie a été ignorée.
  const atFloor = reduction > 0 && Number(payment.total) <= Number(payment.floor || 0) + 0.005;
  const helper = atFloor
    ? `Réduction maximale ${formatCurrency(accommodation)} : elle ne peut pas dépasser l'hébergement.`
    : `Calcul auto (${formatCurrency(bucketsTotal)})`;

  const lineLabel = (l) => {
    const qty = Number(l.qty || 0);
    const unit = Number(l.unitPrice || 0);
    return qty > 1 && unit > 0 ? `${l.label} · ${qty} × ${formatCurrency(unit)}` : l.label;
  };

  return (
    <Box sx={{ px: { xs: 1.5, sm: 2 }, py: 1.5, border: '1px solid', borderColor: 'divider', borderRadius: 1 }}>
      <Typography variant="body2" sx={{ fontWeight: 600 }}>
        Encaissé à l'arrivée : paiement unique de {formatCurrency(payment.total)}
        {' '}le {displayDate(payment.at)} — {payment.means}
      </Typography>
      {payment.cash && (
        <Typography variant="caption" color="text.secondary">Hors comptabilité (caisse interne).</Typography>
      )}
      {/* Sans détail — un seau dont l'attribution n'a jamais été capturée, une charge utile d'avant
          cette spec — on retombe sur la légende par seau : dégradé, jamais inventé. */}
      {lines.length === 0 && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
          {(payment.covers || []).map((c) => `${c.label} ${formatCurrency(c.amount)}`).join(' · ')}
        </Typography>
      )}
      {lines.length > 0 && (
        <Stack spacing={0.25} sx={{ mt: 1 }}>
          {lines.map((l, i) => (
            <Box key={`${l.kind}-${i}`} sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}>
              <Typography variant="body2" color="text.secondary">{lineLabel(l)}</Typography>
              <Typography
                variant="body2"
                sx={{ fontWeight: 600, whiteSpace: 'nowrap', color: l.offered ? 'success.main' : 'inherit' }}
              >
                {l.offered && Number(l.originalAmount || 0) > 0 && (
                  <Box component="span" sx={{ textDecoration: 'line-through', color: 'text.disabled', mr: 0.5 }}>
                    {formatCurrency(l.originalAmount)}
                  </Box>
                )}
                {formatCurrency(l.amount)}
              </Typography>
            </Box>
          ))}
          {reduction > 0 && (
            <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}>
              <Typography variant="body2" color="text.secondary">Réduction accordée</Typography>
              <Typography variant="body2" sx={{ fontWeight: 600, whiteSpace: 'nowrap', color: 'warning.main' }}>
                − {formatCurrency(reduction)}
              </Typography>
            </Box>
          )}
          {tip > 0 && (
            <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}>
              <Typography variant="body2" color="text.secondary">Pourboire</Typography>
              <Typography variant="body2" sx={{ fontWeight: 600, whiteSpace: 'nowrap', color: 'success.main' }}>
                + {formatCurrency(tip)}
              </Typography>
            </Box>
          )}
          <Divider sx={{ my: 0.5 }} />
          <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}>
            <Typography variant="body2" sx={{ fontWeight: 700 }}>Total encaissé</Typography>
            <Typography variant="body2" sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
              {formatCurrency(payment.total)}
            </Typography>
          </Box>
        </Stack>
      )}
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        spacing={1}
        sx={{ mt: 1, alignItems: { sm: 'flex-start' } }}
      >
        {!readOnly && (
          <ArithmeticTextField
            label="Total encaissé"
            value={adjusted ? payment.total : ''}
            onCommit={onCommitTotal}
            size="small"
            disabled={busy}
            error={Boolean(error)}
            helperText={error || helper}
            sx={{ maxWidth: { sm: 220 }, width: { xs: '100%', sm: 'auto' }, ...AMOUNT_FIELD_SX }}
          />
        )}
        {/* specs/payments/single-payment-from-the-fiche.md rule 10 — undoing releases exactly the buckets the
            group named; one paid outside it is never touched. */}
        <Button
          size="small"
          variant="text"
          disabled={busy}
          onClick={onUndo}
          sx={{
            textTransform: 'none', px: 0, minHeight: 44,
            alignSelf: { xs: 'flex-start', sm: 'center' },
          }}
        >
          Annuler ce paiement
        </Button>
      </Stack>
    </Box>
  );
}

/**
 * ComplementDetail — what sits under a complement row of the ledger, folded under « Détail »
 * (specs/payments/reservation-payment-ledger.md rule 22, §9 Q5): the itemised lines, the operator's adjusted
 * amount with its accounting split, and an optional `extra` node (« Percevoir en fin de séjour »).
 * Marking it perceived is the row's own action now. Shared by the arrival, end-of-stay and merged
 * complements (specs/sas/defer-arrival-complement-to-checkout.md §3.2), so they can never drift apart.
 *
 * Props: `lines` ([{ label, amount, detail?, offerable?, offered?, originalAmount? }] — `detail` is the server's arithmetic of an itemised gap line, « 1 × 25 € × 2 nuits »; one row each: label and detail left, amount right, rule 14 of the gap-lines spec;
 * an `offerable` line carries « Offrir » through `onToggleLine`, specs/sas/offer-whole-complement.md rule 13), `offerAll` (`{ allOffered, onToggle }`, « Tout offrir » beside the total), `removalNote`,
 * the adjustment (`overrideValue`, `onOverrideCommit`, `autoAmount`, `allocation`, `floor`, `adjustDisabledReason`) and `extra`.
 */
function ComplementDetail({
  lines = [], overrideValue, onOverrideCommit, autoAmount, allocation = null, floor = null, adjustDisabledReason = '',
  extra = null, onToggleLine = null, offerAll = null, removalNote = '',
}) {
  const adjusted = overrideValue !== '' && overrideValue != null;
  const adjustable = typeof onOverrideCommit === 'function';
  const atFloor = adjusted && floor != null && Number(floor) > 0
    && Number(overrideValue) <= Number(floor) + 0.005;
  // Rule 12 — the helper says which of the two gestures holds: an offered line or a typed amount (the last one wins and clears the other).
  const anyOffered = Boolean(onToggleLine) && lines.some((l) => l.offerable && l.offered && l.origin !== 'endOfStay');
  const offerToggles = Boolean(onToggleLine) && lines.some((l) => l.offerable && l.origin !== 'endOfStay');
  const helper = adjustDisabledReason
    || (anyOffered
      ? 'Lignes offertes : taper un montant les efface.'
      : atFloor
        ? `Minimum ${formatCurrency(floor)} : taxe de séjour et hébergement ne sont pas ajustables.`
        : adjusted
          ? `${offerToggles ? 'Montant tapé : les lignes offertes sont effacées. ' : ''}Montant figé — l'écart est absorbé par le total du séjour.`
          : `Calcul auto (${formatCurrency(autoAmount)})`);
  return (
    <Box sx={{ mt: 1, pl: 1.5, borderLeft: '2px solid', borderColor: 'divider', display: 'grid', gap: 1 }}>
      {lines.length > 0 && (
        <Box>
          {lines.map((line, i) => (
            <Box key={i} sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
              {/* Rule 6 — a tourist tax the added people do not explain has no toggle: the tooltip says why. */}
              <Tooltip title={!line.offerable && line.reason ? line.reason : ''} disableHoverListener={!(!line.offerable && line.reason)}>
                <Typography variant="body2" sx={{ color: 'text.secondary', minWidth: 0, flex: 1, overflowWrap: 'anywhere' }}>
                  {line.detail ? `${line.label} · ${line.detail}` : line.label}
                </Typography>
              </Tooltip>
              <Typography variant="body2" sx={{ color: 'text.secondary', whiteSpace: 'nowrap', textDecoration: line.offered ? 'line-through' : 'none' }}>
                {formatCurrency(line.offered && line.originalAmount != null ? line.originalAmount : (line.amount || 0))}
              </Typography>
              {onToggleLine && line.offerable && (
                // Rule 14 — an arrival line follows the lock of the « Montant ajusté » field (disabled, its reason as tooltip).
                <Tooltip title={line.origin !== 'endOfStay' ? adjustDisabledReason : ''} disableHoverListener={line.origin === 'endOfStay' || !adjustDisabledReason}>
                  <span>
                    <OfferButton offered={Boolean(line.offered)} onClick={() => onToggleLine(line)} disabled={line.origin !== 'endOfStay' && Boolean(adjustDisabledReason)} />
                  </span>
                </Tooltip>
              )}

            </Box>
          ))}
          {removalNote && <Typography variant="body2" color="text.secondary">{removalNote}</Typography>}
          {offerAll && (
            <Box sx={{ mt: 0.5 }}>
              <Tooltip title={offerAll.disabledReason || ''} disableHoverListener={!offerAll.disabledReason}>
                <span>
                  <OfferButton offered={offerAll.allOffered} onClick={offerAll.onToggle} disabled={Boolean(offerAll.disabledReason)} label={offerAll.allOffered ? '✓ Tout offert' : 'Tout offrir'} />
                </span>
              </Tooltip>
            </Box>
          )}
        </Box>
      )}
      {adjustable && (
        <Box>
          {/* specs/sas/adjustable-complement-amounts.md §3.1 — le montant annoncé au client l'emporte sur
              le calcul, même après encaissement. Vider le champ rend la main au moteur. */}
          <Tooltip title={adjustDisabledReason} disableHoverListener={!adjustDisabledReason}>
            <span>
              <ArithmeticTextField
                label="Montant ajusté (€)"
                value={overrideValue == null ? '' : overrideValue}
                onCommit={(v) => onOverrideCommit(v)}
                disabled={Boolean(adjustDisabledReason)}
                size="small"
                helperText={helper}
                sx={{ maxWidth: { sm: 280 }, width: '100%', ...AMOUNT_FIELD_SX }}
              />
            </span>
          </Tooltip>
          {/* §3.6 — ce qui partira en comptabilité, poste par poste. */}
          {adjusted && allocation && (
            <Box sx={{ mt: 0.5 }}>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontWeight: 600 }}>
                Ventilation comptable
              </Typography>
              {allocation.map((poste) => (
                <Typography key={poste.label} variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                  {poste.label} : {formatCurrency(poste.amount)}{poste.locked ? ' (inchangé)' : ''}
                </Typography>
              ))}
            </Box>
          )}
        </Box>
      )}
      {extra}
    </Box>
  );
}

// What the PATCH flips for each ledger row (specs/payments/reservation-payment-ledger.md rules 8, 14).
const MARK_FIELDS = {
  deposit: { flag: 'depositPaid', date: 'depositPaidDate' },
  balance: { flag: 'balancePaid', date: 'balancePaidDate' },
  complement: { flag: 'complementPaid', date: 'complementPaidDate', cash: 'complementPaidCash' },
  checkoutComplement: { flag: 'complementPaid', date: 'complementPaidDate', cash: 'complementPaidCash' },
  endOfStayComplement: { flag: 'endOfStayComplementPaid', date: 'endOfStayComplementPaidDate', cash: 'endOfStayComplementPaidCash' },
  cautionReceived: { flag: 'cautionReceived', date: 'cautionReceivedDate' },
  cautionReturned: { flag: 'cautionReturned', date: 'cautionReturnedDate' },
};
const LOCKED_AMOUNT_REASON = 'Séjour commencé : déverrouiller la fiche pour modifier les montants.';
const STATEMENT_DIRTY_REASON = 'Fiche modifiée : enregistrer ou annuler les modifications avant de corriger le relevé.';
const AMOUNT_ROWS = new Set(['deposit', 'balance', 'complement', 'checkoutComplement', 'endOfStayComplement']);
const EDITOR_LABELS = { deposit: "Montant de l'acompte (€)", balance: 'Montant du solde (€)' };

/**
 * Finance card: the price block (« Prix hébergement brut / ajusté ») and the payments ledger
 * (specs/payments/reservation-payment-ledger.md). Every row, state, amount, action and refusal comes from the
 * server (`ledger`); this component keeps only which panel is open and the drafts. Reads everything
 * from the reservation form context — no props.
 */
const DEPOSIT_DISABLED_LOCK_REASONS = {
  'collected-by-link': 'Acompte perçu par un lien de paiement : remboursement pour l’annuler.',
};

// specs/sas/force-item-to-complement.md rule 20.
const TAX_IN_COMPLEMENT_LOCK_REASONS = {
  'collected-on-solde': 'Taxe encaissée avec le solde : décocher le solde d’abord.',
  'collected-on-acompte': 'Taxe encaissée avec l’acompte : décocher l’acompte d’abord.',
  'collected-on-installment': 'Taxe encaissée avec une échéance.',
};

// specs/devis/devis-discount-line.md rules 1, 5, 8, 9 — « Réduction sur le séjour »: one discount, a percentage or an amount, and the label the guest reads
// on the devis. The server judges the value (`quote.stayDiscountError`) and says what it takes off (`quote.stayDiscount`); this block types and prints.
const STAY_DISCOUNT_LABEL_MAX = 60;
const STAY_DISCOUNT_TEXTS = {
  title: 'Réduction sur le séjour',
  percent: 'Réduction (%)',
  amount: 'Réduction (€)',
  label: 'Libellé (facultatif)',
  labelHelper: 'Imprimé sur le devis. Vide : « Réduction ».',
  empty: 'Vide : pas de réduction.',
};

function StayDiscountBlock({ form, updateForm, quote, disabled }) {
  const mode = form.stayDiscountMode === 'amount' ? 'amount' : 'percent';
  const refusal = quote?.stayDiscountError?.message || '';
  const applied = quote?.stayDiscount || null;
  const helper = refusal || (applied
    ? `− ${formatCurrency(applied.amount)} sur ${formatCurrency(applied.base)}`
    : STAY_DISCOUNT_TEXTS.empty);
  return (
    <Box>
      <Typography variant="subsectionHeader" sx={{ mb: 1 }}>{STAY_DISCOUNT_TEXTS.title}</Typography>
      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: 'auto minmax(0, 1fr) minmax(0, 1.4fr)' }, alignItems: 'start' }}>
        <ToggleButtonGroup
          exclusive
          value={mode}
          onChange={(_, next) => { if (next) updateForm({ stayDiscountMode: next }); }}
          aria-label="Type de réduction"
          size="small"
          disabled={disabled}
          sx={{ justifySelf: 'start' }}
        >
          <ToggleButton value="percent" aria-label="En pourcentage" sx={{ minWidth: 52, minHeight: 44 }}>%</ToggleButton>
          <ToggleButton value="amount" aria-label="En euros" sx={{ minWidth: 52, minHeight: 44 }}>€</ToggleButton>
        </ToggleButtonGroup>
        <TextField
          label={STAY_DISCOUNT_TEXTS[mode]}
          value={form.stayDiscountValue ?? ''}
          onChange={(e) => updateForm({ stayDiscountValue: e.target.value })}
          error={Boolean(refusal)}
          helperText={helper}
          disabled={disabled}
          fullWidth
          size="small"
          sx={AMOUNT_FIELD_SX}
          slotProps={{ htmlInput: { inputMode: 'decimal', autoComplete: 'off' } }}
        />
        <TextField
          label={STAY_DISCOUNT_TEXTS.label}
          value={form.stayDiscountLabel ?? ''}
          onChange={(e) => updateForm({ stayDiscountLabel: e.target.value })}
          helperText={STAY_DISCOUNT_TEXTS.labelHelper}
          disabled={disabled}
          fullWidth
          size="small"
          slotProps={{ htmlInput: { maxLength: STAY_DISCOUNT_LABEL_MAX, autoComplete: 'off' } }}
        />
      </Box>
    </Box>
  );
}

export default function FinanceSection() {
  const {
    formSectionCardSx, formSectionContentSx, sectionGridSx,
    form, updateForm, pricingQuote, accommodationBasePriceDisplay, isPlatformSale,
    isDevisMode, reservationId, editingReservationId, isReservationLocked, formReadOnly = false, refreshToCurrentPricing, collectRequest = null, clearCollectRequest,
    saveThenRun, reloadReservationFinance,
    midStayNoteOpen, setMidStayNoteOpen, midStayNote,
    refundableLines = [],
    refundOverpaymentTtc = 0,
    refundOverpaymentLines = [],
    refundDialogOpen, setRefundDialogOpen, createRefund, deleteRefund,
    // A cancelled fiche is a disabled fieldset, yet a refund is still its legitimate write
    // (specs/planning/calendar-property-parity.md rule 25): the button goes through a portal to a node outside it.
    refundHost = null,
    // specs/payments/payment-link-lifecycle.md rule 56 (O2) — on a closed fiche, where « Marquer remboursé » is drawn instead.
    closedActionsHost = null,
    // specs/payments/reservation-payment-ledger.md — the ledger and its three server round-trips.
    ledger = null, checkLedgerEdit, applyLedgerPatch, markFromLedger, resendPaymentRequest, withdrawPaymentLink, settlePaymentLink, previewStatementDraft,
    // specs/payments/direct-installments.md — the plan of a direct reservation and its setter.
    installmentPlan = null, setInstallmentPlan, fichePristine = true,
    // specs/payments/quote-installments-switch.md — the saved devis's offer (schedule + control), from the server.
    quotePaymentOffer = null,
    // specs/payments/disable-deposit-per-reservation.md rule 13 — why « Sans acompte » cannot be ticked, from the server.
    depositDisabledLockedReason = null,
    // specs/payments/quote-full-or-installments.md rule 2 — the establishment asks no acompte (the server says so): « Sans acompte » has nothing to switch.
    generalDepositOff = false,
    // guest-app rule 113 a — the notes paid online, which the row neither adjusts nor puts back: { [noteId]: reason }, from the server.
    midStayNoteLocks = {},
    midStayNoteCheques = {},
    touristTaxInComplementLockedReason = null,
  } = useReservationForm();
  const depositDisabledLockReason = DEPOSIT_DISABLED_LOCK_REASONS[depositDisabledLockedReason] || null;
  const taxInComplementLockReason = form.touristTaxInComplement ? null : (TAX_IN_COMPLEMENT_LOCK_REASONS[touristTaxInComplementLockedReason] || null);
  const { confirm } = useAppDialogs();
  const { showError, showSuccess } = useToast();
  const [penaltyOpen, setPenaltyOpen] = useState(false);
  const [arrivalPayDate, setArrivalPayDate] = useState(localIsoToday());
  const [arrivalPayBusy, setArrivalPayBusy] = useState(false);
  const [arrivalPayError, setArrivalPayError] = useState('');
  // specs/payments/mixed-method-payments.md rules 21-22 — « Plusieurs moyens » on the single payment, closed by default.
  const [arrivalSplitOpen, setArrivalSplitOpen] = useState(false);
  const [arrivalTenders, setArrivalTenders] = useState(null);
  // specs/payments/cheque-planned-bank-date.md rules 1, 3 — « Chèque » opens its planned date; null while untouched.
  const [arrivalCheque, setArrivalCheque] = useState(false);
  const [arrivalChequeDate, setArrivalChequeDate] = useState(null);
  const [arrivalChequeError, setArrivalChequeError] = useState('');
  const [arrivalChequeNumber, setArrivalChequeNumber] = useState('');
  const [arrivalChequeNumberError, setArrivalChequeNumberError] = useState('');
  const closeArrivalCheque = () => { setArrivalCheque(false); setArrivalChequeDate(null); setArrivalChequeError(''); setArrivalChequeNumber(''); setArrivalChequeNumberError(''); };
  const panels = usePaymentLedgerPanels();
  const { panel, close, toggleFold } = panels;
  // specs/reservations/reservation-fiche-declutter.md rule 12 — the summary's « Encaisser » opens the form of the row to collect (its date takes the focus) and
  // brings it into view; an installment is marked from its plan's card. It records nothing: the form's own button does, as the row's own.
  const [collectInstallment, setCollectInstallment] = useState(null);
  useEffect(() => {
    if (!collectRequest) return;
    clearCollectRequest();
    const installment = !collectRequest.remainder && /^installment-(\d+)$/.exec(collectRequest.key);
    if (installment) setCollectInstallment({ number: Number(installment[1]), nonce: collectRequest.nonce });
    else panels.setPanel(collectRequest.remainder ? { key: collectRequest.key, kind: 'remainder', target: collectRequest.remainder } : { key: collectRequest.key, kind: 'mark' });
    const target = installment ? `[data-testid="installment-${installment[1]}"]` : `[data-row="${collectRequest.key}"]`;
    requestAnimationFrame(() => { const el = document.querySelector(target); if (el && el.scrollIntoView) el.scrollIntoView({ block: 'center' }); });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `panels.setPanel` is a state setter; the request is consumed once, by its nonce
  }, [collectRequest]);
  // Rule 41 — the date of a payment undone in this visit, proposed again when it is redone.
  const [undoneDates, setUndoneDates] = useState({});

  // specs/sas/defer-arrival-complement-to-checkout.md §3.2 — the merged block lives on the live quote.
  const checkoutComplement = pricingQuote?.checkoutComplement || form.checkoutComplement || null;
  const complementAdjustment = form.complementAdjustment || { floor: 0, accommodation: 0, tax: 0, allocation: null };
  const arrivalAutoAmount = Number(pricingQuote?.complementAmountAuto || 0);
  // specs/sas/lock-at-arrival-time-and-arrival-complement-lines.md rule 7 — the live quote's itemisation while
  // the fiche is being edited, the stored one otherwise; both are shaped by the server.
  const arrivalComplementLines = pricingQuote?.complementDetailLines ?? (form.arrivalComplementLines || []);
  // specs/payments/refund-and-complement-math-on-the-server.md rule 14 — the end-of-stay lines, the floor, the auto amount, the adjusted total and
  // the « only accommodation » refusal are the server's (the live quote's, else the stored ones).
  const endOfStayLines = pricingQuote?.endOfStayComplementLines ?? (form.endOfStayComplementLines || []);
  const arrivalAdjustDisabledReason = pricingQuote?.complementAdjustDisabledReason ?? checkoutComplement?.adjustDisabledReason ?? '';
  // §3.5 règles 29-30 — l'opérateur saisit le TOTAL ; le serveur le convertit en ajustement d'ARRIVÉE (`complementAmountOverrideDerived`),
  // la fiche l'attend (`complementTypedAmount`) avant d'enregistrer.
  const commitArrivalOverride = (v) => updateForm(v === '' || v == null
    ? { complementAmountOverride: '', complementTypedAmount: null }
    : { complementTypedAmount: Number(v), complementOfferedGaps: [], removeAddedGuests: false });
  // specs/sas/offer-whole-complement.md rules 3, 5, 12-14 — « Offrir » on the cards: the form holds the keys and the removal, the quote answers. The arrival toggles follow the
  // adjustment field's lock; offering clears a typed amount, typing clears the keys (the last gesture wins). The end-of-stay lines (rule 13) are their own keys, offered
  // until the end of stay is collected (the server serves no toggle then).
  const offeredGapKeys = form.complementOfferedGaps || [];
  const removingGuests = Boolean(form.removeAddedGuests);
  const arrivalOfferLines = checkoutComplement && pricingQuote?.checkoutComplement ? checkoutComplement.lines.filter((l) => l.origin === 'arrival') : null;
  const offerToggles = Boolean(arrivalOfferLines) && !formReadOnly && !isReservationLocked;
  const clearTyped = { complementAmountOverride: '', complementTypedAmount: null };
  const keysOfEndOfStay = (lines) => lines.filter((l) => l.origin === 'endOfStay' && l.key && l.offered).map((l) => l.key);
  const offerPropsFor = (lines, { merged = false } = {}) => {
    const offerable = lines.filter((l) => l.offerable);
    if (!offerToggles || offerable.length === 0) return {};
    const allOffered = offerable.every((l) => l.offered);
    const arrival = offerable.filter((l) => l.origin !== 'endOfStay');
    const endOfStay = offerable.filter((l) => l.origin === 'endOfStay');
    const currentEndOfStay = form.endOfStayOfferedLines || keysOfEndOfStay(merged ? lines : endOfStayCardLines);
    const toggleLine = (line) => {
      if (line.origin === 'endOfStay') {
        updateForm({ endOfStayOfferedLines: currentEndOfStay.includes(line.key) ? currentEndOfStay.filter((k) => k !== line.key) : [...currentEndOfStay, line.key] });
      } else if (line.addedGuests) {
        updateForm({ removeAddedGuests: !removingGuests, ...clearTyped });
      } else {
        updateForm({ complementOfferedGaps: offeredGapKeys.includes(line.key) ? offeredGapKeys.filter((k) => k !== line.key) : [...offeredGapKeys, line.key], ...clearTyped });
      }
    };
    const toggleAll = () => updateForm({
      ...(arrival.length ? {
        complementOfferedGaps: allOffered ? [] : arrival.filter((l) => !l.addedGuests).map((l) => l.key),
        removeAddedGuests: !allOffered && arrival.some((l) => l.addedGuests),
        ...clearTyped,
      } : {}),
      ...(endOfStay.length ? { endOfStayOfferedLines: allOffered ? [] : endOfStay.map((l) => l.key) } : {}),
    });
    return {
      onToggleLine: toggleLine,
      offerAll: { allOffered, onToggle: toggleAll, disabledReason: arrival.length ? arrivalAdjustDisabledReason : '' },
      removalNote: removingGuests && arrival.length && pricingQuote?.addedGuestsRemoval ? `${pricingQuote.addedGuestsRemoval.text} à l'enregistrement` : '',
    };
  };
  const endOfStayCardLines = endOfStayLines.map((l) => (l.key ? { ...l, origin: 'endOfStay' } : l));
  const typedAmount = form.complementTypedAmount;
  const withTyped = (shown) => (typedAmount != null ? typedAmount : shown);

  // specs/sas/defer-arrival-complement-to-checkout.md §3.3 — « Percevoir en fin de séjour ».
  const endOfStaySettled = Boolean(form.endOfStayComplementPaid) || Boolean(form.endOfStayComplementPaidCash);
  const deferAccess = complementDeferralAccess({
    editingReservationId,
    isDevisMode,
    complementAmount: Number(pricingQuote?.complementAmount || 0),
    complementPaid: Boolean(form.complementPaid) || Boolean(form.complementPaidCash),
    deferred: Boolean(form.complementDeferredToCheckout),
    locked: Boolean(isReservationLocked),
    endOfStaySettled,
  });
  const onToggleDefer = async (next) => {
    if (next && deferAccess.needsConfirm) {
      const ok = await confirm({
        title: 'Reporter ce complément au départ ?',
        message: 'Il est marqué encaissé. Le reporter le remet à percevoir, avec le complément de fin de séjour, en une seule collecte.',
      });
      if (!ok) return;
    }
    const reopens = next && deferAccess.needsConfirm;
    // R30-C-L2 — the fiche moves only once the server took the switch: a refusal is shown and the stored state re-read.
    try {
      await reservationsApi.markPayment(editingReservationId, {
        complementDeferredToCheckout: next,
        ...(reopens ? { complementPaid: false, complementPaidCash: false } : {}),
      });
    } catch (err) {
      showError(err?.message || 'Report impossible.');
      await reloadReservationFinance();
      return;
    }
    updateForm({
      complementDeferredToCheckout: next,
      ...(reopens ? { complementPaid: false, complementPaidCash: false, complementPaidDate: '' } : {}),
    });
    await reloadReservationFinance();
  };
  const deferButton = deferAccess.visible ? (
    <Box>
      <Tooltip
        title={deferAccess.reason ? '' : (deferAccess.checked
          ? 'Le complément d\'arrivée est encaissé au départ, avec le complément de fin de séjour — une seule collecte.'
          : 'Regrouper ce complément avec celui de fin de séjour : une seule ligne, un seul encaissement.')}
      >
        <span style={{ display: 'block' }}>
          <Button
            size="small"
            variant={deferAccess.checked ? 'contained' : 'outlined'}
            color={deferAccess.checked ? 'info' : 'inherit'}
            disabled={deferAccess.disabled}
            onClick={() => onToggleDefer(!deferAccess.checked)}
            sx={{ textTransform: 'none', minHeight: 44 }}
          >
            {deferAccess.checked ? 'Perçu en fin de séjour ✓' : 'Percevoir en fin de séjour'}
          </Button>
        </span>
      </Tooltip>
      {deferAccess.reason ? (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
          {deferAccess.reason}
        </Typography>
      ) : null}
    </Box>
  ) : null;

  // specs/plugins/plugins-phase-p-productisation.md rule 45 — the server's answer, never the platform's name.
  const isPlatform = Boolean(isPlatformSale);
  // Rule 14 — the accommodation-only « Réduction (%) » is gone from a stay that does not use it; one that does keeps the field, and it stays on screen
  // until the fiche is left (typing 0 must not make the field vanish under the cursor).
  const [legacyDiscountSeen, setLegacyDiscountSeen] = useState(false);
  const legacyDiscountInUse = Number(form.discountPercent || 0) > 0;
  useEffect(() => { if (legacyDiscountInUse) setLegacyDiscountSeen(true); }, [legacyDiscountInUse]);
  const showLegacyDiscount = legacyDiscountInUse || legacyDiscountSeen;
  // specs/reservations/reservation-fiche-declutter.md rule 21 — on a stored reservation the adjusted price and the discount fold under « Ajuster le prix »;
  // what is set stays in plain text, and a refusal of the server on the discount unfolds them. A quote, a fiche being created and a platform stay show them as before.
  const adjustable = Boolean(reservationId) && !isDevisMode && !isPlatform;
  const [adjustOpen, setAdjustOpen] = useState(false);
  const adjustRefused = Boolean(pricingQuote?.stayDiscountError?.message);
  const adjustShown = !adjustable || adjustOpen || adjustRefused;
  const stayDiscountTyped = String(form.stayDiscountValue ?? '').trim();
  const adjustedFacts = [
    form.customPrice !== '' && `Prix hébergement ajusté : ${formatCurrency(Number(form.customPrice))}`,
    legacyDiscountInUse && `Réduction hébergement : ${Number(form.discountPercent)} %`,
    stayDiscountTyped !== '' && `Réduction sur le séjour : ${stayDiscountTyped} ${form.stayDiscountMode === 'amount' ? '€' : '%'}${form.stayDiscountLabel ? ` · ${form.stayDiscountLabel}` : ''}`,
  ].filter(Boolean);
  const midStayNotes = parseEndOfStayDetail(form.midStaySettledNotes);
  const showMidStayNotes = Boolean(midStayNote?.visible);
  const pendingMidStayLines = parseEndOfStayDetail(form.endOfStayComplementDetail)
    .filter((l) => l && l.source === 'midStayExtra' && Number(l.amount) > 0);

  // Loop t25 — the lines' report counts only for the due on screen (`tendersForDue`), for the button and the request alike.
  const arrivalTendersNow = tendersForDue(arrivalTenders, Math.round(Number(form.arrivalPayment?.collectible?.total || 0) * 100));
  const runArrivalPayment = async (mode) => {
    if (!editingReservationId) return;
    if (mode === 'split' && !(arrivalTendersNow && arrivalTendersNow.canSubmit && arrivalTendersNow.live())) return;
    setArrivalPayBusy(true);
    setArrivalPayError('');
    setArrivalChequeError('');
    setArrivalChequeNumberError('');
    try {
      if (mode === 'cheque') {
        const cents = Math.round(Number(form.arrivalPayment?.collectible?.total || 0) * 100);
        await reservationsApi.settleArrivalPayment(editingReservationId, 'split', arrivalPayDate, {
          expectedAmountCents: cents, tenders: [chequeTender(cents, arrivalChequeDate, arrivalPayDate, arrivalChequeNumber)],
        });
      } else if (mode === 'split') {
        await reservationsApi.settleArrivalPayment(editingReservationId, mode, arrivalPayDate, {
          expectedAmountCents: Math.round(Number(form.arrivalPayment?.collectible?.total || 0) * 100),
          tenders: arrivalTendersNow.tenders,
          shortfall: arrivalTendersNow.shortfall,
        });
      } else {
        await reservationsApi.settleArrivalPayment(editingReservationId, mode, arrivalPayDate);
      }
      if (mode === 'split') setArrivalSplitOpen(false);
      closeArrivalCheque();
      await reloadReservationFinance();
    } catch (err) {
      if (isChequeDateRefusal(err)) setArrivalChequeError(err.message);
      else if (isChequeNumberRefusal(err)) setArrivalChequeNumberError(err.message);
      else setArrivalPayError(err?.message || 'L\'encaissement n\'a pas pu être enregistré.');
    } finally {
      setArrivalPayBusy(false);
    }
  };
  const commitArrivalTotal = async (value) => {
    if (!editingReservationId) return;
    setArrivalPayBusy(true);
    setArrivalPayError('');
    try {
      await reservationsApi.adjustArrivalPayment(editingReservationId, value === '' || value == null ? null : Number(value));
      await reloadReservationFinance();
    } catch (err) {
      setArrivalPayError(err?.message || 'Le total encaissé n\'a pas pu être enregistré.');
    } finally {
      setArrivalPayBusy(false);
    }
  };

  const onAdjustNote = async (note, patch) => {
    await reservationsApi.markPayment(editingReservationId, { adjustMidStayNote: { id: note.id, ...patch } });
    await reloadReservationFinance();
  };
  const onCancelNote = async (note) => {
    const ok = await confirm({
      title: 'Reporter cette note au départ ?',
      message: 'Ses prestations rejoignent le complément de fin de séjour, à encaisser en une seule fois. La note disparaît du registre.',
    });
    if (!ok) return;
    try {
      await reservationsApi.markPayment(editingReservationId, { cancelMidStayNote: { id: note.id } });
    } catch (err) {
      showError(err?.message || 'Report impossible.');
    }
    await reloadReservationFinance();
  };
  // The note's settlement runs after the fiche's save, which does not wait for it: the dialog waits here, so a refusal
  // keeps it open with the server's wording instead of closing on an unseen error. Only the settlement decides: the
  // re-read that follows is best effort, so a failed one never reports a stored settlement as refused nor leaves the
  // dialog busy (mid-stay-notes rule 24 reading R32-C-L2).
  const saveThenSettle = (settle) => new Promise((resolve, reject) => {
    Promise.resolve(saveThenRun(async () => {
      let refusal = null;
      try {
        await settle();
      } catch (err) {
        refusal = err;
        showError(err?.message || 'Encaissement impossible.');
      }
      try { await reloadReservationFinance(); } catch { /* the settlement's outcome is already known */ }
      if (refusal) reject(refusal); else resolve();
    })).then((saved) => { if (saved !== true) reject(saveRefused()); }, reject);
  });
  // Pricing-components rule 101 (reading 2026-11-17, loop t14 UI14-1) — a save the fiche refused (a validation alert, a declined
  // confirmation, the fiche re-reading) is a failure too: the dialog stays open, nothing was recorded.
  const saveThenSellOnly = () => Promise.resolve(saveThenRun(reloadReservationFinance)).then((saved) => {
    if (saved !== true) throw saveRefused();
  });

  // ── Ledger actions (rules 8-14, 19, 25-26, 28) ─────────────────────────────
  const rows = ledger?.rows || [];
  const openOverpaymentRow = rows.find((r) => r.key === 'overpayment' && r.action && r.action.kind === 'refund') || null;
  // The plan replaces the acompte and the solde: their « Sans acompte » switch has nothing to switch.
  const hasInstallmentPlan = Boolean(installmentPlan && installmentPlan.installments && installmentPlan.installments.length > 0);
  const onAction = async (row) => {
    const action = row.action || {};
    if (action.kind === 'refund') {
      setRefundDialogOpen(row.refundPrefill || { overpaymentTtc: refundOverpaymentTtc, overpaymentLines: refundOverpaymentLines });
      return;
    }
    if (action.kind === 'closeObligation') {
      const ok = await confirm({ title: action.confirmTitle, message: `${row.label} : ${formatCurrency(row.amount)}`, confirmLabel: action.confirmLabel, cancelLabel: 'Annuler' });
      if (!ok) return;
      try {
        await reservationsApi.closeRefundObligation(editingReservationId, action.obligationId, 'settled');
        await reloadReservationFinance();
      } catch (err) {
        showError(err?.message || 'Clôture impossible.');
      }
      return;
    }
    if (action.kind === 'deleteRefund') {
      const ok = await confirm({ title: 'Supprimer ce remboursement ?', message: 'L\'avoir correspondant sera supprimé.', confirmColor: 'error' });
      if (ok) await deleteRefund(action.refundId);
      return;
    }
    if (action.kind === 'undo') {
      // §9 Q4 — the confirmation names the date and the accounting entry (server wording).
      const ok = await confirm({ title: `${action.confirmLabel || 'Annuler la perception'} ?`, message: action.confirm, confirmLabel: action.confirmLabel || 'Annuler la perception', cancelLabel: 'Garder' });
      if (!ok) return;
      const fields = MARK_FIELDS[row.key];
      if (!fields) return;
      try {
        // specs/payments/mixed-method-payments.md rule 51 — a payment over several rows is taken back whole.
        if (action.wholePayment) await reservationsApi.settleArrivalPayment(editingReservationId, 'undo');
        else if (action.unpay) await reservationsApi.markPayment(editingReservationId, action.unpay);
        else await reservationsApi.markPayment(editingReservationId, { [fields.flag]: false, ...(fields.cash ? { [fields.cash]: false } : {}) });
        if (row.paidDate) setUndoneDates((prev) => ({ ...prev, [row.key]: row.paidDate }));
        await reloadReservationFinance();
      } catch (err) {
        showError(err.message || 'Annulation impossible.');
      }
    }
  };

  // Stable across renders, so the editor's preview only runs when its figures change (review L3).
  const previewStatement = useCallback(
    (statement) => reservationsApi.previewPlatformStatement(editingReservationId, statement),
    [editingReservationId],
  );

  const writeStatement = async (statement) => {
    try {
      const answer = await reservationsApi.updatePlatformStatement(editingReservationId, statement);
      showSuccess(answer?.netLabel?.tone === 'warning' ? 'Relevé enregistré avec un écart sur le virement.' : 'Relevé enregistré.');
      close();
      await reloadReservationFinance();
    } catch (err) {
      showError(err.message || 'Relevé non enregistré.');
    }
  };

  const submitMark = async (row, { date, cash, payout, commission, tenders, shortfall }) => {
    const fields = MARK_FIELDS[row.key];
    const body = { [fields.flag]: true, [fields.date]: date };
    // specs/payments/mixed-method-payments.md rules 1-10 — the lines replace the caisse-interne switch.
    if (tenders) {
      // A cheque recorded by the switch needs no « Plusieurs moyens » on the row (cheque-planned-bank-date rule 7).
      const res = await markFromLedger({
        ...body, expectedAmountCents: (row.action.split || row.action.cheque).dueCents, tenders, ...(shortfall ? { shortfall } : {}),
      });
      if (res && res.ok) close();
      return res;
    }
    if (cash && fields.cash) body[fields.cash] = true;
    // Rule 11 — the amount the operator saw, to the cent.
    if (AMOUNT_ROWS.has(row.key) && row.amount != null) body.expectedAmountCents = Math.round(Number(row.amount) * 100);
    // Rule 34 — the transfer (and the commission, if taken) ride the mark: no full save of the fiche.
    if (payout != null) {
      body.platformPayoutAmount = payout;
      if (commission != null) body.platformCommissionAmount = commission;
    }
    const res = await markFromLedger(body);
    if (res && res.ok) close();
    return res;
  };

  // Rules 24, 30 — a penalty is declared and removed where the payout is, on a locked fiche too: the server writes
  // it, the fiche only re-reads what the server moved.
  const removePenalty = async (penalty) => {
    const ok = await confirm({ title: 'Supprimer la pénalité ?', message: penalty.label, confirmLabel: 'Supprimer' });
    if (!ok) return;
    try {
      const answer = await reservationsApi.removePlatformPenalty(editingReservationId, penalty.id);
      showSuccess(answer.message || 'Pénalité supprimée.');
      await reloadReservationFinance();
      close();
    } catch (err) { showError(err?.message || 'Suppression impossible.'); }
  };

  // specs/payments/payment-link-lifecycle.md rule 42 — the server words the confirmation; the page withdraws and re-reads.
  const askWithdraw = async (withdraw) => {
    const ok = await confirm({
      title: withdraw.confirmTitle,
      message: withdraw.confirmMessage,
      confirmLabel: withdraw.confirmLabel,
      cancelLabel: 'Annuler',
      confirmColor: 'error',
    });
    if (ok) await withdrawPaymentLink(withdraw.linkId);
  };

  // Rule 56 — a payment received after a withdrawal by hand: recorded on the stay, or marked refunded.
  const askSettle = async (linkId, outcome, action) => {
    const ok = await confirm({
      title: action.confirmTitle,
      message: action.confirmMessage,
      confirmLabel: action.confirmLabel,
      cancelLabel: 'Annuler',
      confirmColor: 'primary',
    });
    if (ok) await settlePaymentLink(linkId, outcome);
  };

  // specs/payments/mixed-method-payments.md rules 17, 20 — a correction or a reste goes straight to the server, then the
  // fiche re-reads its money like after any other payment.
  const runSplit = async (call, closeSplit) => {
    try {
      await call();
      closeSplit();
      await reloadReservationFinance();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message || 'Enregistrement impossible.', field: err?.field || null };
    }
  };
  const modifySettlement = (settlementId, { date, tenders, shortfall }, closeSplit) => runSplit(
    () => reservationsApi.modifySettlement(editingReservationId, settlementId, { date, tenders, shortfall }),
    closeSplit,
  );
  const collectRemainder = (r, { date, tenders, shortfall }, closeSplit) => runSplit(() => reservationsApi.collectSettlementRemainder(editingReservationId, {
    targetKind: r.targetKind, targetKey: r.targetKey, date, tenders, shortfall,
  }), closeSplit);

  const renderPenalties = (row) => {
    const penaltyLines = row.detail?.penalties || [];
    if (penaltyLines.length === 0 && !(row.penaltyAction && editingReservationId)) return null;
    return (
      <>
        {penaltyLines.map((p) => (
          <Stack key={p.id} direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
            <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{p.label}</Typography>
            <Tooltip title="Supprimer la pénalité">
              <span>
                <IconButton aria-label="Supprimer la pénalité" disabled={!fichePristine} onClick={() => removePenalty(p)} sx={{ minWidth: 44, minHeight: 44 }}>
                  <DeleteIcon fontSize="small" />
                </IconButton>
              </span>
            </Tooltip>
          </Stack>
        ))}
        {row.penaltyAction && editingReservationId && (
          <Tooltip title={fichePristine ? '' : 'Enregistrer ou annuler les modifications avant de déclarer une pénalité.'}>
            <span>
              <Button size="small" variant="text" disabled={!fichePristine} onClick={() => setPenaltyOpen(true)} sx={{ minHeight: 44, textTransform: 'none' }}>
                {row.penaltyAction.label}
              </Button>
            </span>
          </Tooltip>
        )}
      </>
    );
  };

  const foldable = (row, { groupFirst }) => Boolean(row.detail?.slot || (groupFirst && form.arrivalPayment?.covers));

  const renderFold = (row, { groupFirst }) => {
    const slot = row.detail?.slot;
    return (
      <>
        {slot === 'complement' && (
          <ComplementDetail
            lines={arrivalOfferLines || arrivalComplementLines}
            {...offerPropsFor(arrivalOfferLines || [])}
            overrideValue={withTyped(form.complementAmountOverride)}
            onOverrideCommit={commitArrivalOverride}
            autoAmount={arrivalAutoAmount}
            allocation={complementAdjustment.allocation}
            floor={complementAdjustment.floor}
            adjustDisabledReason={arrivalAdjustDisabledReason}
            extra={deferButton}
          />
        )}
        {slot === 'checkoutComplement' && (
          <ComplementDetail
            lines={checkoutComplement?.lines || []}
            {...offerPropsFor(pricingQuote?.checkoutComplement ? (checkoutComplement?.lines || []) : [], { merged: true })}
            overrideValue={withTyped(checkoutComplement?.overrideTotal ?? '')}
            onOverrideCommit={commitArrivalOverride}
            autoAmount={checkoutComplement?.autoAmount}
            allocation={complementAdjustment.allocation}
            floor={checkoutComplement?.floor}
            adjustDisabledReason={arrivalAdjustDisabledReason}
            extra={deferButton}
          />
        )}
        {slot === 'endOfStayComplement' && (
          <ComplementDetail
            lines={endOfStayCardLines}
            {...offerPropsFor(endOfStayCardLines)}
            overrideValue={form.endOfStayComplementAmountOverride}
            onOverrideCommit={(v) => updateForm({ endOfStayComplementAmountOverride: v })}
            autoAmount={pricingQuote?.endOfStayComplementAutoTotal != null
              ? pricingQuote.endOfStayComplementAutoTotal
              : form.endOfStayComplementAmountAuto}
          />
        )}
        {slot === 'midStayNotes' && (
          <Box sx={{ mt: 1, pl: 1.5, borderLeft: '2px solid', borderColor: 'divider' }}>
            {midStayNotes.map((note) => (
              <MidStayNoteRow
                key={note.id}
                note={note}
                settled={endOfStaySettled}
                lockedReason={(midStayNoteLocks && midStayNoteLocks[note.id]) || null}
                cheque={Boolean(midStayNoteCheques && midStayNoteCheques[note.id])}
                onCancel={() => onCancelNote(note)}
                onAdjust={(patch) => onAdjustNote(note, patch)}
              />
            ))}
          </Box>
        )}
        {groupFirst && form.arrivalPayment?.covers && (
          <Box sx={{ mt: 1 }}>
            <ArrivalPaymentCard
              payment={form.arrivalPayment}
              busy={arrivalPayBusy}
              error={arrivalPayError}
              readOnly={isReservationLocked}
              onCommitTotal={commitArrivalTotal}
              onUndo={() => runArrivalPayment('undo')}
            />
          </Box>
        )}
      </>
    );
  };

  // Only the platform's statement is the reservation's own panel; the mark, the locked reason and the amount editor are the ledger's.
  const renderStatementPanel = (row) => {
    if (panel.kind !== 'statement') return null;
    // specs/platforms/platform-statement-after-payout.md rules 5, 11 — a received payout or a locked fiche writes the
    // statement at once through its own PATCH; otherwise it is a draft saved with the fiche, as before.
    const received = row.amountEdit?.received || null;
    const writesNow = Boolean(editingReservationId) && Boolean(row.amountEdit?.correctable) && (Boolean(received) || isReservationLocked);
    return (
      <PlatformStatementEditor
        form={form}
        pricingQuote={pricingQuote}
        withDepositCommission={Boolean(pricingQuote?.platformTakesDeposit)}
        locked={writesNow ? !fichePristine : isReservationLocked}
        lockedReason={writesNow && !fichePristine ? STATEMENT_DIRTY_REASON : null}
        received={received}
        preview={writesNow ? previewStatement : previewStatementDraft}
        computeCommission={reservationsApi.computePlatformCommission}
        onError={showError}
        onApply={writesNow ? (patch) => writeStatement(patch) : (patch) => { updateForm(patch); close(); }}
        onCancel={close}
      />
    );
  };

  const markFormProps = (row) => ({
    previousDate: undoneDates[row.key] || null,
    checkPayout: (payout) => reservationsApi.computePlatformCommission({
      platform: form.platform,
      gross: form.platformGrossAmount,
      payout,
      touristTax: form.platformTouristTaxAmount,
      acompteCommission: form.acompteCommissionAmount,
      expectedNet: row.action.payout.expected,
      forMark: true,
      taxEstimate: pricingQuote?.touristTaxPlatformEstimate ?? pricingQuote?.touristTaxOriginalTotal ?? form.touristTaxTotal,
    }),
  });

  // Rule 56 (O2) — a closed fiche is a disabled fieldset: the refund of a payment to settle is drawn outside it.
  const toSettle = closedActionsHost && settlePaymentLink
    ? rows.flatMap((r) => [r.detail?.link, ...(r.detail?.otherLinks || [])]).filter((l) => l && l.settle && l.settle.refunded)
    : [];
  // specs/planning/calendar-property-parity.md rule 25 reading of 2026-11-02 — so is the deletion of a refund made after the
  // cancellation; its row in the ledger, inside the fieldset, shows no button. A duplicate set aside takes no refund.
  const toDelete = closedActionsHost && refundHost ? rows.filter((r) => r.action && r.action.kind === 'deleteRefund') : [];
  // specs/payments/payment-schedule-and-cancellation.md rule 59 — so is the return of a caution the cancelled stay still holds.
  const toReturn = closedActionsHost && refundHost ? rows.filter((r) => r.key === 'cautionReturned' && r.action && r.action.kind === 'mark') : [];
  const drawnOutside = [...toDelete, ...toReturn];
  const ledgerRows = drawnOutside.length > 0 ? rows.map((r) => (drawnOutside.includes(r) ? { ...r, action: null } : r)) : rows;
  const returnCaution = async () => {
    const ok = await confirm({ title: 'Restituer la caution ?', message: 'Restitution datée d’aujourd’hui.', confirmLabel: 'Restituer', cancelLabel: 'Garder' });
    if (!ok) return;
    try {
      await reservationsApi.markPayment(editingReservationId, { cautionReturned: true });
      await reloadReservationFinance();
    } catch (err) {
      showError(err.message || 'Restitution impossible.');
    }
  };
  const closedLineSx = { display: 'flex', flexWrap: 'wrap', columnGap: 1.25, alignItems: 'center', color: 'text.secondary', fontSize: '0.8125rem' };
  const closedLines = (toSettle.length > 0 || toDelete.length > 0 || toReturn.length > 0) ? (
    <Stack spacing={0.5}>
      {toSettle.map((l) => (
        <Box key={l.settle.linkId} sx={closedLineSx}>
          <span>{l.label}</span>
          <Button size="small" variant="text" onClick={() => askSettle(l.settle.linkId, 'refunded', l.settle.refunded)} sx={{ minHeight: 44, textTransform: 'none' }}>
            {l.settle.refunded.label}
          </Button>
        </Box>
      ))}
      {toDelete.map((r) => (
        <Box key={r.key} sx={closedLineSx}>
          <span style={{ overflowWrap: 'anywhere' }}>{`${r.label} ${formatCurrency(r.amount)} · ${r.stateLabel}`}</span>
          <Button
            size="small"
            variant="text"
            color="error"
            aria-label={`${r.action.label} : ${r.label} ${formatCurrency(r.amount)}`}
            onClick={() => onAction(r)}
            sx={{ minHeight: 44, textTransform: 'none' }}
          >
            {r.action.label}
          </Button>
        </Box>
      ))}
      {toReturn.map((r) => (
        <Box key={r.key} sx={closedLineSx}>
          <span style={{ overflowWrap: 'anywhere' }}>{`${r.label} ${formatCurrency(r.amount)} · ${r.stateLabel}`}</span>
          <Button
            size="small"
            variant="text"
            aria-label={`${r.action.label} : ${r.label} ${formatCurrency(r.amount)}`}
            onClick={returnCaution}
            sx={{ minHeight: 44, textTransform: 'none' }}
          >
            {r.action.label}
          </Button>
        </Box>
      ))}
    </Stack>
  ) : null;
  // On a cancelled fiche they follow « + Nouveau remboursement » in the same place (the footer); on a duplicate set
  // aside, which takes no refund, they stand alone.
  const closedActions = closedLines && !refundHost && createPortal(closedLines, closedActionsHost);


  const refundButton = (
    <Button variant="text" onClick={() => setRefundDialogOpen(true)} sx={{ minHeight: 44, textTransform: 'none' }}>
      + Nouveau remboursement
    </Button>
  );

  const footer = (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={{ xs: 0, sm: 1 }} sx={{ mt: 1.5, alignItems: { xs: 'flex-start', sm: 'center' }, flexWrap: 'wrap' }}>
      {showMidStayNotes && (
        <Tooltip title={midStayNote?.reason || ''}>
          <span>
            <Button variant="text" disabled={Boolean(midStayNote?.disabled)} onClick={() => setMidStayNoteOpen(true)} sx={{ minHeight: 44, textTransform: 'none' }}>
              + Nouvelle note
            </Button>
          </span>
        </Tooltip>
      )}
      {!isDevisMode && editingReservationId && (refundHost ? createPortal(<>{refundButton}{closedLines}</>, refundHost) : refundButton)}
    </Stack>
  );

  return (
    <Card variant="outlined" sx={formSectionCardSx}>
      {closedActions}
      <CardContent sx={formSectionContentSx}>
        <Box sx={{ position: 'relative', zIndex: 10 }}>
          <Stack spacing={2}>
            <Box>
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, mb: 2, flexWrap: 'wrap' }}>
                <Typography variant="sectionHeader" sx={{ mb: 0 }}>Finance</Typography>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                  {adjustable && !adjustRefused && <FoldToggle expanded={adjustOpen} onToggle={() => setAdjustOpen((v) => !v)}>{adjustOpen ? 'Replier' : 'Ajuster le prix'}</FoldToggle>}
                  {(isDevisMode || reservationId) && (
                    <Button variant="outlined" color="warning" size="small" onClick={refreshToCurrentPricing} disabled={isReservationLocked}>
                      Actualiser tarifs
                    </Button>
                  )}
                </Box>
              </Box>

              {!adjustShown && adjustedFacts.length > 0 && (
                <Stack spacing={0.25} sx={{ mb: 0.5 }}>
                  {adjustedFacts.map((fact) => <Typography key={fact} variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>{fact}</Typography>)}
                </Stack>
              )}

              {adjustShown && (<>
              <AdjustedPriceBlock
                grossLabel="Prix hébergement brut"
                grossValue={accommodationBasePriceDisplay}
                adjustedLabel="Prix hébergement ajusté"
                adjustedValue={form.customPrice}
                onCommitAdjusted={(v) => updateForm({ customPrice: v })}
                hideAdjusted={isPlatform}
                deltaText={form.customPrice !== '' && accommodationBasePriceDisplay
                  ? (pricingQuote?.accommodationDeltaType === 'reduction'
                    ? `Réduction: ${formatCurrency(pricingQuote.accommodationDeltaAmount || 0)}`
                    : pricingQuote?.accommodationDeltaType === 'increase'
                      ? `Augmentation: ${formatCurrency(pricingQuote.accommodationDeltaAmount || 0)}`
                      : 'Aucun écart')
                  : null}
                formatAmount={formatCurrency}
                containerSx={sectionGridSx}
              >
                {showLegacyDiscount && (
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 1.5 }}>
                    <TextField
                      label={isPlatform ? 'Réduction (%)' : 'Réduction hébergement (%)'}
                      type="number"
                      value={form.discountPercent}
                      onChange={(e) => updateForm({ discountPercent: Number(e.target.value), customPrice: '' })}
                      fullWidth
                      size="small"
                      sx={AMOUNT_FIELD_SX}
                      slotProps={{ htmlInput: { min: 0, max: 100 } }}
                    />
                    <TextField
                      select
                      label="Réduction sur"
                      value={form.discountTarget || 'nights'}
                      onChange={(e) => updateForm({ discountTarget: e.target.value })}
                      disabled={formReadOnly}
                      fullWidth
                      size="small"
                      helperText="Les ventes ajoutées plus tard ne sont pas couvertes."
                    >
                      {DISCOUNT_TARGETS.map((target) => <MenuItem key={target.value} value={target.value}>{target.label}</MenuItem>)}
                    </TextField>
                  </Stack>
                )}
              </AdjustedPriceBlock>

              {!isPlatform && (
                <Box sx={{ mt: 2 }}>
                  <StayDiscountBlock form={form} updateForm={updateForm} quote={pricingQuote} disabled={formReadOnly || isReservationLocked} />
                </Box>
              )}
              </>)}
            </Box>

            <Divider />

            {/* specs/plugins/plugins-phase-1-sdk.md rule 58 (I4) — a focus region: a payment form that closes or goes busy under the focus leaves it here. */}
            <FocusKeeper>
              <Typography variant="subsectionHeader" sx={{ mb: 1 }}>Paiements</Typography>

              {/* specs/payments/single-payment-from-the-fiche.md §3.1 — several buckets still to collect: offer
                  to record them as the ONE payment the guest made. */}
              {form.arrivalPayment?.collectible && !isReservationLocked && fichePristine && (
                // specs/plugins/plugins-phase-1-sdk.md rule 58 (I4) — a focus region: « Encaisser » going busy leaves the focus in the block.
                <FocusKeeper sx={{ px: { xs: 1.5, sm: 2 }, py: 1.5, mb: 1.5, border: '1px solid', borderColor: 'divider', borderRadius: 1 }}>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    Encaisser en une fois : {formatCurrency(form.arrivalPayment.collectible.total)}
                  </Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
                    {form.arrivalPayment.collectible.buckets.map((b) => `${b.label} ${formatCurrency(b.amount)}`).join(' · ')}
                  </Typography>
                  <DateField
                    label="Encaissé le"
                    size="small"
                    value={arrivalPayDate}
                    onChange={(e) => setArrivalPayDate(e.target.value)}
                    error={Boolean(arrivalPayError)}
                    helperText={arrivalPayError || ' '}
                    sx={{ maxWidth: 200 }}
                  />
                  {arrivalSplitOpen && (
                    <Box sx={{ mt: 0.5, mb: 1 }}>
                      <TenderLines
                        dueCents={Math.round(Number(form.arrivalPayment.collectible.total || 0) * 100)}
                        methods={splitMethodsOf(rows)}
                        onChange={setArrivalTenders}
                        receivedDate={arrivalPayDate}
                        chequeError={arrivalChequeError}
                        chequeNumberError={arrivalChequeNumberError}
                        disabled={arrivalPayBusy}
                        autoFocus
                      />
                    </Box>
                  )}
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 0.5, alignItems: { sm: 'center' } }}>
                    {arrivalSplitOpen ? (
                      <Button
                        variant="contained"
                        disabled={arrivalPayBusy || !arrivalPayDate || !(arrivalTendersNow && arrivalTendersNow.canSubmit)}
                        onClick={() => runArrivalPayment('split')}
                        sx={{ textTransform: 'none', minHeight: 44, borderRadius: 999 }}
                      >
                        {TENDER_TEXTS.collect(formatCurrency(arrivalTendersNow && arrivalTendersNow.gapCents > 0
                          ? arrivalTendersNow.receivedCents / 100
                          : form.arrivalPayment.collectible.total))}
                      </Button>
                    ) : (
                      <>
                        <Button variant="outlined" disabled={arrivalPayBusy || !arrivalPayDate} onClick={() => runArrivalPayment('card')} sx={{ textTransform: 'none', minHeight: 44 }}>
                          CB
                        </Button>
                        <Button
                          variant="outlined"
                          aria-pressed={arrivalCheque}
                          disabled={arrivalPayBusy || !arrivalPayDate}
                          onClick={() => (arrivalCheque ? closeArrivalCheque() : setArrivalCheque(true))}
                          sx={{ textTransform: 'none', minHeight: 44, ...(arrivalCheque ? { bgcolor: 'action.selected' } : {}) }}
                        >
                          {CHEQUE_TEXTS.choice}
                        </Button>
                        <Button variant="outlined" disabled={arrivalPayBusy || !arrivalPayDate} onClick={() => runArrivalPayment('cash')} sx={{ textTransform: 'none', minHeight: 44 }}>
                          Caisse interne
                        </Button>
                      </>
                    )}
                    <Button
                      variant="text"
                      data-split-toggle="arrival"
                      onClick={() => { setArrivalSplitOpen((v) => !v); setArrivalTenders(null); setArrivalPayError(''); closeArrivalCheque(); }}
                      sx={{ textTransform: 'none', minHeight: 44, color: 'text.secondary', ml: { sm: 'auto !important' } }}
                    >
                      {arrivalSplitOpen ? TENDER_TEXTS.close : TENDER_TEXTS.open}
                    </Button>
                  </Stack>
                  {arrivalCheque && (
                    <Box sx={{ mt: 1.5, display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, gap: 1, alignItems: { sm: 'flex-start' } }}>
                      <ChequeDateField
                        value={arrivalChequeDate}
                        receivedDate={arrivalPayDate}
                        error={arrivalChequeError}
                        number={arrivalChequeNumber}
                        numberError={arrivalChequeNumberError}
                        disabled={arrivalPayBusy}
                        onChange={setArrivalChequeDate}
                        onNumberChange={setArrivalChequeNumber}
                      />
                      <Button
                        variant="contained"
                        disabled={arrivalPayBusy || !arrivalPayDate || !chequeDateOf(arrivalChequeDate, arrivalPayDate)}
                        onClick={() => runArrivalPayment('cheque')}
                        sx={{ textTransform: 'none', minHeight: 44, borderRadius: 999 }}
                      >
                        {TENDER_TEXTS.collect(formatCurrency(form.arrivalPayment.collectible.total))}
                      </Button>
                    </Box>
                  )}
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                    « Caisse interne » : encaissé hors comptabilité, comme un complément en liquide.
                  </Typography>
                </FocusKeeper>
              )}

              {isDevisMode && (
                <QuoteSettlementBlock
                  offered={form.quoteInstallmentsOffered ?? null}
                  count={form.quoteInstallmentsCount ?? null}
                  onChange={updateForm}
                  paymentOffer={pricingQuote?.paymentOffer || quotePaymentOffer}
                  generalOn={Boolean(pricingQuote?.quoteInstallmentsGeneral)}
                  disabled={formReadOnly || isReservationLocked}
                />
              )}

              {/* Rule 23 — no card for a plan that does not exist and cannot be created, nor for one entirely paid: its rows are in the ledger below. */}
              {editingReservationId && !isDevisMode && installmentPlan && installmentPlan.eligible && (installmentPlan.canCreate || installmentPlan.gap > 0 || installmentPlan.installments.some((i) => i.status !== 'paid')) && (
                <Box sx={{ mb: 2 }}>
                  <InstallmentPlanCard
                    key={editingReservationId}
                    reservationId={editingReservationId}
                    plan={installmentPlan}
                    collect={collectInstallment}
                    onCollected={() => setCollectInstallment(null)}
                    nextDueKey={ledger?.nextDueKey || null}
                    disabled={!fichePristine}
                    today={localIsoToday()}
                    onPlanChange={setInstallmentPlan}
                    onMoneyChanged={reloadReservationFinance}
                  />
                </Box>
              )}

              <PaymentLedger
                rows={ledgerRows}
                closing={ledger?.closing || null}
                nextDueKey={ledger?.nextDueKey || null}
                formatAmount={formatCurrency}
                footer={footer}
                panels={panels}
                today={localIsoToday()}
                locked={isReservationLocked}
                lockedReason={LOCKED_AMOUNT_REASON}
                onAction={onAction}
                onSubmitMark={submitMark}
                markFormProps={markFormProps}
                onCheckAmount={checkLedgerEdit}
                onApplyAmount={applyLedgerPatch}
                onRefundFromAmount={(refund) => setRefundDialogOpen({ overpaymentTtc: refund.amount, overpaymentLines: null })}
                amountLabelFor={(row) => EDITOR_LABELS[row.key] || 'Montant (€)'}
                renderPanel={renderStatementPanel}
                foldable={foldable}
                renderFold={renderFold}
                renderPenalties={renderPenalties}
                onResend={resendPaymentRequest}
                onWithdraw={withdrawPaymentLink ? askWithdraw : undefined}
                onSettle={settlePaymentLink && !closedActionsHost ? askSettle : undefined}
                onModifySettlement={modifySettlement}
                onCollectRemainder={collectRemainder}
                renderBefore={<BankScheduleSummary schedule={ledger?.schedule} />}
              />
            </FocusKeeper>

            {/* The split settings of the stay: they move money between the rows above. */}
            {(!isPlatform || Boolean(pricingQuote?.platformTakesDeposit) || (Number(pricingQuote?.touristTaxTotal || 0) > 0 && !pricingQuote?.touristTaxCollectedOnArrival)) && (
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={{ xs: 0, sm: 2 }} useFlexGap sx={{ flexWrap: 'wrap' }}>
                {(!isPlatform || Boolean(pricingQuote?.platformTakesDeposit)) && !hasInstallmentPlan && !generalDepositOff && (
                  <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', maxWidth: { sm: 340 } }}>
                    <FormControlLabel
                      control={(
                        <Switch
                          checked={Boolean(form.depositDisabled)}
                          onChange={(e) => updateForm({
                            depositDisabled: e.target.checked,
                            // specs/payments/disable-deposit-per-reservation.md — the server enforces the same.
                            ...(e.target.checked ? { depositPaid: false, depositPaidDate: '' } : {}),
                          })}
                          // disable-deposit-per-reservation.md rule 14 — a lock never freezes the switch ON: it may be unticked, never ticked.
                          disabled={(isReservationLocked && !editingReservationId) || (Boolean(depositDisabledLockedReason) && !form.depositDisabled)}
                          slotProps={{ input: { 'aria-describedby': depositDisabledLockReason ? 'deposit-disabled-lock-reason' : undefined } }}
                        />
                      )}
                      label={<Typography variant="body2">Sans acompte</Typography>}
                      sx={{ minHeight: 44, m: 0 }}
                    />
                    {depositDisabledLockReason && (
                      <FieldNote flush id="deposit-disabled-lock-reason" sx={{ mb: 1, lineHeight: 1.4 }}>
                        {depositDisabledLockReason}
                      </FieldNote>
                    )}
                  </Box>
                )}
                {/* Per-item routing for the tourist tax (spec force-item-to-complement.md §6.4). */}
                {Number(pricingQuote?.touristTaxTotal || 0) > 0 && !pricingQuote?.touristTaxCollectedOnArrival && !pricingQuote?.touristTaxOfferedByPlatform && (
                  <Box sx={{ display: 'flex', flexDirection: 'column' }}>
                    <Tooltip title="Lorsque cette option est activée, la taxe de séjour n'est pas comprise dans l'acompte ni le solde : elle est intégralement perçue dans le Complément à percevoir (par exemple, encaissée à l'arrivée)." arrow describeChild>
                      <FormControlLabel
                        control={(
                          <Switch
                            checked={Boolean(form.touristTaxInComplement)}
                            onChange={(e) => updateForm({ touristTaxInComplement: e.target.checked })}
                            disabled={Boolean(taxInComplementLockReason)}
                            slotProps={{ input: { 'aria-describedby': taxInComplementLockReason ? 'tax-in-complement-lock-reason' : undefined } }}
                          />
                        )}
                        label={(
                          <Typography variant="body2">
                            Taxe de séjour en complément{' '}
                            <Typography component="span" variant="caption" color="text.secondary">
                              ({formatCurrency(pricingQuote.touristTaxTotal)})
                            </Typography>
                          </Typography>
                        )}
                        sx={{ minHeight: 44, m: 0 }}
                      />
                    </Tooltip>
                    {taxInComplementLockReason && (
                      <FieldNote flush id="tax-in-complement-lock-reason" sx={{ mb: 1, lineHeight: 1.4 }}>
                        {taxInComplementLockReason}
                      </FieldNote>
                    )}
                  </Box>
                )}
              </Stack>
            )}
          </Stack>
        </Box>
        {showMidStayNotes && (
          <MidStayNoteDialog
            open={Boolean(midStayNoteOpen)}
            onClose={() => setMidStayNoteOpen(false)}
            pendingLines={pendingMidStayLines}
            onSettle={({ checkedKeys, opening }, cash, split = null) => saveThenSettle(() => reservationsApi.markPayment(editingReservationId, {
              settleMidStayNote: { checkedKeys, opening: opening.map(({ key, amount }) => ({ key, amount })), cash },
              // specs/payments/mixed-method-payments.md rule 1 — the note's lines, checked against its total by the server.
              ...(split ? { expectedAmountCents: split.expectedAmountCents, tenders: split.tenders, ...(split.shortfall ? { shortfall: split.shortfall } : {}) } : {}),
            }))}
            onSellOnly={saveThenSellOnly}
          />
        )}
        {editingReservationId && (
          <PlatformPenaltyDialog open={penaltyOpen} onClose={() => setPenaltyOpen(false)} reservationId={editingReservationId} source="fiche" onDone={async () => { await reloadReservationFinance(); close(); }} />
        )}
        {!isDevisMode && editingReservationId && (
          <RefundDialog
            open={Boolean(refundDialogOpen)}
            onClose={() => setRefundDialogOpen(false)}
            reservationId={editingReservationId}
            refundableLines={refundableLines}
            overpaymentTtc={refundDialogOpen && refundDialogOpen.overpaymentTtc ? refundDialogOpen.overpaymentTtc : 0}
            overpaymentLines={refundDialogOpen && refundDialogOpen.overpaymentLines ? refundDialogOpen.overpaymentLines : null}
            defaultMethod={(refundDialogOpen && refundDialogOpen.method) || 'transfer'}
            cashPart={(refundDialogOpen && refundDialogOpen.cashPart) || null}
            openOverpaymentTtc={openOverpaymentRow ? Number(openOverpaymentRow.amount || 0) : 0}
            onUseOverpayment={() => openOverpaymentRow && onAction(openOverpaymentRow)}
            onSubmit={createRefund}
          />
        )}
      </CardContent>
    </Card>
  );
}

// The methods the server listed on any markable row (specs/payments/mixed-method-payments.md rule 4); TenderLines falls
// back to its own copy when none is at hand.
function splitMethodsOf(rows) {
  const row = (rows || []).find((r) => r && r.action && r.action.split && Array.isArray(r.action.split.methods));
  return row ? row.action.split.methods : null;
}
