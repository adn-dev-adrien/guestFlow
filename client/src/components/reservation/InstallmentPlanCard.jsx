/**
 * InstallmentPlanCard — the « Échéancier » of a direct reservation (specs/payments/direct-installments.md §6).
 *
 * Renders the server's `installmentPlan` payload and posts the operator's inputs (count, dates, amounts); it
 * computes no amount, date or status (CLAUDE.md §6.0). Every change saves at once through the API, like the
 * ledger's marks, and the answer replaces the plan.
 *
 * The count stepper follows the rapid clicks: the count shown moves at once, only the final count is sent
 * once clicks stop (300 ms), and a reply older than the last request never moves it back. Its two buttons are
 * never unmounted, so a click always lands on the button actually pressed.
 *
 * A date is sent when its field is left (or Enter), never per keystroke; an amount likewise. A value the server
 * refused is not sent again until it changes.
 *
 * While the fiche has unsaved changes the card is read-only (rule 44): the plan follows what is SAVED.
 *
 * Specific to the reservation fiche (a list of dated amounts nothing else edits).
 *
 * Props:
 *   reservationId:  number
 *   plan:           the `installmentPlan` payload ({ eligible, canCreate, reason, countLocked, frozen, total,
 *                   paid, remaining, gap, minCount, maxCount, count, canRequest, arrivalDate, closed, arrivalRest,
 *                   deposit, installments[] }) — `closed` (rule 53): no installment adjusts, `arrivalRest` what the
 *                   arrival complement carries then (rule 54), `deposit` the acompte collected before the plan (rule 60)
 *   today:          `YYYY-MM-DD` — the day the mark form proposes
 *   disabled:       the fiche is dirty: nothing here may be changed until it is saved
 *   onPlanChange:   (plan) → void — the server's answer, to keep
 *   onMoneyChanged: () → void — the plan moved the stay's money: re-read the ledger
 *   collect:        { number, nonce } | null — the fiche's summary asks to mark installment `number` paid: its form opens (reservation-fiche-declutter rule 12)
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, IconButton, InputAdornment, Stack, TextField, Tooltip, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import CheckIcon from '@mui/icons-material/Check';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import SendIcon from '@mui/icons-material/SendOutlined';
import RemoveIcon from '@mui/icons-material/Remove';
import { paymentsApi } from '../../services/paymentsApi';
import { reservationsApi } from '../../services/reservationsApi';
import DateField from '../DateField';
import StatusBadge from '../StatusBadge';
import PaymentMarkForm from './PaymentMarkForm';
import { useToast } from '../DialogProvider';
import { formatAmountInput, formatCurrency, displayDate } from '../../utils/formatters';
import * as t from '../../constants/installmentStrings';
import { isLinkAlreadyPaid } from '../../constants/paymentLinks';
import IconAction from '../IconAction';

const COUNT_DEBOUNCE_MS = 300;
const DEFAULT_COUNT = 3;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const BADGE = { paid: 'success', late: 'error', requested: 'info', toRequest: 'warning', upcoming: 'neutral' };

// Icon-only row action: the tooltip carries the words, the aria-label names the button. The span keeps the
// tooltip alive on a disabled button.
function RowAction({ label, icon, onClick, disabled, filled }) {
  return (
    <Tooltip title={label} enterDelay={300} enterNextDelay={300}>
      <span>
        <IconButton
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
          sx={{
            width: 44,
            height: 44,
            border: '1px solid',
            borderColor: filled ? 'primary.main' : 'divider',
            touchAction: 'manipulation',
            ...(filled ? { bgcolor: 'primary.main', color: 'primary.contrastText', '&:hover': { bgcolor: 'primary.dark' } } : {}),
            '&.Mui-disabled': filled ? { bgcolor: 'action.disabledBackground', borderColor: 'transparent' } : {},
          }}
        >
          {icon}
        </IconButton>
      </span>
    </Tooltip>
  );
}

// The fiche column can be narrow even on a wide screen: the layout follows the width of the card, not the
// window's. Narrow = a two-line card (number + status, then date + amount, then the actions); wide = one line.
const WIDE = '@container (min-width: 720px)';
const HEADER_WIDE = '@container (min-width: 560px)';

// The grid only names the areas the row really fills, so an empty zone never adds a row gap. The marks under a
// typed amount (« fixé », « Ajuster automatiquement », « +X € ajoutés ») have their own area: left of the amount
// on a wide card, a full-width line under date + amount on a narrow one — never inside the amount's cell, where
// they would push the amount off the date's line.
function rowLayout({ hasActions, hasError, hasMarks, hasNote }) {
  const narrow = ['"n badge"', '"date amt"', hasMarks && '"mark mark"', hasActions && '"acts acts"', hasNote && '"note note"', hasError && '"err err"'].filter(Boolean).join(' ');
  const wideAreas = ['n', 'date', hasMarks ? 'mark' : '.', 'amt', 'badge', hasActions && 'acts'].filter(Boolean);
  const wideMain = `"${wideAreas.join(' ')}"`;
  const underMain = (name) => `". ${wideAreas.slice(1).map(() => name).join(' ')}"`;
  const wide = [wideMain, hasNote && underMain('note'), hasError && underMain('err')].filter(Boolean).join(' ');
  return {
    gridTemplateColumns: '1fr auto',
    gridTemplateAreas: narrow,
    [WIDE]: {
      gridTemplateColumns: hasActions ? '34px 170px 1fr auto auto auto' : '34px 170px 1fr auto auto',
      gridTemplateAreas: wide,
    },
  };
}

// Whole euros stay bare (« 334 »), cents get the French comma (« 250,50 ») so the field reads as typed.
const amountText = (amount) => (Number.isInteger(Number(amount)) ? String(amount) : formatAmountInput(amount));
const sameCents = (a, b) => Math.round(Number(a) * 100) === Math.round(Number(b) * 100);

// Rule 60 — the acompte collected before the plan: a paid row, read-only, which the plan neither moves nor counts.
function DepositRow({ deposit }) {
  return (
    <Box
      data-testid="installment-deposit"
      sx={{
        display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '4px 12px', p: 1.25,
        border: '1px solid', borderColor: 'success.light', borderRadius: 2, bgcolor: 'success.soft', [WIDE]: { p: 1.5 },
      }}
    >
      <Typography sx={{ fontWeight: 600, color: 'text.secondary' }}>{t.DEPOSIT_NAME}</Typography>
      <Typography sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums', ml: 'auto' }}>{formatCurrency(deposit.amount)}</Typography>
      <StatusBadge status="success" label={t.DEPOSIT_PAID(deposit.paidDate ? displayDate(deposit.paidDate) : '—')} />
    </Box>
  );
}

// specs/payments/quote-full-or-installments.md rule 22 — « Règlement : Paiement intégral / En 3 fois », the server's wording in a chip. `title`
// (the plan's own heading) leads the header of a plan; without it the line stands alone above the empty state.
function SettlementHeader({ plan, title = null }) {
  const settlement = plan.settlement;
  return (
    <Box sx={{ flex: title ? 1 : undefined, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1, mb: title ? 0 : 0.5 }}>
      {title && <Typography variant="sectionHeader">{title}</Typography>}
      {settlement && (
        <Box data-testid="installment-settlement" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>
          <Typography variant="body2" color="text.secondary">{t.SETTLEMENT_LABEL}</Typography>
          <StatusBadge status={settlement.kind === 'installments' ? 'info' : 'neutral'} label={settlement.label} />
        </Box>
      )}
    </Box>
  );
}

function InstallmentRow({ installment, arrivalDate, dateError, amountError, busy, locked, canRequest, onDate, onAmount, onSend, onCopy, onPay, onRelease, nextDue }) {
  const paid = installment.status === 'paid';
  const [dateDraft, setDateDraft] = useState(installment.dueDate);
  const [amountDraft, setAmountDraft] = useState(amountText(installment.amount));
  // What the server holds wins again once its refusal is gone, or the plan moved under the field. Done during
  // the render that brings the answer, not in an effect: an effect runs later and could overwrite what is typed
  // right after the field comes back.
  const [seenDate, setSeenDate] = useState({ value: installment.dueDate, error: dateError });
  if (seenDate.value !== installment.dueDate || seenDate.error !== dateError) {
    setSeenDate({ value: installment.dueDate, error: dateError });
    if (!dateError) setDateDraft(installment.dueDate);
  }
  const [seenAmount, setSeenAmount] = useState({ value: installment.amount, error: amountError });
  if (seenAmount.value !== installment.amount || seenAmount.error !== amountError) {
    setSeenAmount({ value: installment.amount, error: amountError });
    if (!amountError) setAmountDraft(amountText(installment.amount));
  }

  // Nothing is sent while a change is on its way (rule 52): the field is disabled then, and a blur reaching it
  // anyway must not post the same value twice.
  const commitDate = (value) => {
    if (busy || locked) return;
    if (!ISO_DAY.test(value) || value === installment.dueDate) return;
    if (dateError && dateError.value === value) return;
    onDate(installment, value);
  };
  const commitAmount = () => {
    if (busy || locked) return;
    const typed = amountDraft.replace(/\s/g, '').replace(',', '.');
    if (typed === '' || sameCents(typed, installment.amount)) { setAmountDraft(amountText(installment.amount)); return; }
    if (amountError && amountError.value === typed) return;
    onAmount(installment, typed);
  };

  const showAmountInput = installment.amountEditable;
  const hasActions = !paid;
  const error = dateError || amountError;
  const hasMarks = Boolean(installment.amountEdited || installment.canRelease || installment.added > 0);
  // specs/payments/quote-full-or-installments.md rules 8, 23 — the server names the installment (the first is the « Acompte ») and gives the reference the guest writes on the transfer.
  const hasNote = Boolean(installment.label || installment.reference);
  return (
    <Box
      data-testid={`installment-${installment.number}`}
      sx={{
        display: 'grid',
        alignItems: 'center',
        columnGap: 1.5,
        rowGap: 1,
        p: 1.25,
        border: '1px solid',
        borderColor: paid ? 'success.light' : 'divider',
        borderRadius: 2,
        ...(paid ? { bgcolor: 'success.soft' } : {}),
        [WIDE]: { p: 1.5 },
        ...rowLayout({ hasActions, hasError: Boolean(error), hasMarks, hasNote }),
        transition: 'background-color 250ms ease',
        '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
      }}
    >
      <Typography sx={{ gridArea: 'n', fontWeight: 600, color: 'text.secondary' }}>{installment.number}</Typography>

      <Box sx={{ gridArea: 'date' }}>
        {paid ? (
          <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
            {displayDate(installment.paidDate || installment.dueDate)}
          </Typography>
        ) : (
          <DateField
            size="small"
            fullWidth
            value={dateDraft}
            disabled={busy || locked}
            error={Boolean(dateError)}
            onChange={(e) => setDateDraft(e.target.value)}
            onBlur={(e) => commitDate(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') commitDate(e.target.value); }}
            slotProps={{ htmlInput: { 'aria-label': t.DATE_LABEL(installment.number), max: arrivalDate || undefined, 'aria-invalid': dateError ? 'true' : undefined } }}
            sx={{ '& input': { fontSize: 16 } }}
          />
        )}
      </Box>

      {hasMarks && (
        <Box sx={{ gridArea: 'mark', justifySelf: 'end', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', columnGap: 1.5, lineHeight: 1.2, [WIDE]: { flexDirection: 'column', alignItems: 'flex-end' } }}>
          {installment.amountEdited && (
            <Typography variant="caption" color="info.text" sx={{ display: 'block' }}>{t.PINNED_MARK}</Typography>
          )}
          {installment.canRelease && (
            <Button size="small" disabled={busy || locked} onClick={() => onRelease(installment)} sx={{ minHeight: 44, px: 0, textTransform: 'none', textDecoration: 'underline' }}>
              {t.ACTION_RELEASE}
            </Button>
          )}
          {installment.added > 0 && (
            <Typography variant="caption" color="warning.text" sx={{ display: 'block' }}>{t.ADDED_MARK(formatCurrency(installment.added))}</Typography>
          )}
        </Box>
      )}

      <Box sx={{ gridArea: 'amt', justifySelf: 'end' }}>
        {showAmountInput ? (
          <TextField
            size="small"
            value={amountDraft}
            disabled={busy || locked}
            error={Boolean(amountError)}
            onChange={(e) => setAmountDraft(e.target.value)}
            onBlur={commitAmount}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitAmount(); } }}
            slotProps={{
              input: { endAdornment: <InputAdornment position="end">€</InputAdornment> },
              htmlInput: { inputMode: 'decimal', 'aria-label': t.AMOUNT_LABEL(installment.number), 'aria-invalid': amountError ? 'true' : undefined },
            }}
            sx={{ width: 104, [WIDE]: { width: 120 }, '& input': { textAlign: 'right', fontWeight: 600, fontSize: 16, fontVariantNumeric: 'tabular-nums' } }}
          />
        ) : (
          <Typography sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums', minHeight: 40, display: 'flex', alignItems: 'center' }}>{formatCurrency(installment.amount)}</Typography>
        )}
      </Box>

      <Box sx={{ gridArea: 'badge', justifySelf: 'end' }}>
        <StatusBadge status={BADGE[installment.status] || 'neutral'} label={installment.statusLabel} />
      </Box>

      {hasActions && (
        <Stack direction="row" spacing={0.75} sx={{ gridArea: 'acts', justifyContent: 'flex-end' }}>
          {installment.linkUrl && installment.requestedAt && (
            <RowAction label={t.ACTION_COPY} icon={<ContentCopyIcon fontSize="small" />} onClick={() => onCopy(installment)} />
          )}
          {!installment.requestedAt && canRequest && (
            <RowAction label={t.ACTION_SEND} icon={<SendIcon fontSize="small" />} disabled={busy || locked} onClick={() => onSend(installment)} />
          )}
          <RowAction label={t.ACTION_PAY} icon={<CheckIcon fontSize="small" />} disabled={busy || locked} onClick={() => onPay(installment)} filled={nextDue} />
        </Stack>
      )}

      {hasNote && (
        <Typography variant="caption" color="text.secondary" data-testid={`installment-note-${installment.number}`} sx={{ gridArea: 'note', overflowWrap: 'anywhere' }}>
          {[installment.label, installment.reference ? `${t.REFERENCE_PREFIX}${installment.reference}` : null].filter(Boolean).join(' · ')}
        </Typography>
      )}

      {error && (
        <Typography role="alert" variant="body2" color="error" sx={{ gridArea: 'err' }}>
          {error.message}
        </Typography>
      )}
    </Box>
  );
}

export default function InstallmentPlanCard({ reservationId, plan, today, disabled = false, collect = null, onCollected = () => {}, nextDueKey = null, onPlanChange, onMoneyChanged }) {
  const { showError, showSuccess } = useToast();
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState({});
  const [markingId, setMarkingId] = useState(null);
  const [confirmCount, setConfirmCount] = useState(null);
  // A count is on its way (clicks being gathered, or the request in flight): nothing else may start.
  const [settling, setSettling] = useState(false);

  // The stepper: what the operator asked for (`wanted`), what is shown, the pending send, the last request.
  const [shown, setShown] = useState(plan.count || DEFAULT_COUNT);
  const wanted = useRef(plan.count || DEFAULT_COUNT);
  const lastSent = useRef(plan.count);
  const timer = useRef(null);
  const sequence = useRef(0);
  const inFlight = useRef(false);
  const planRef = useRef(plan);
  planRef.current = plan;

  useEffect(() => {
    if (timer.current === null && !inFlight.current && plan.count) {
      wanted.current = plan.count;
      lastSent.current = plan.count;
      setShown(plan.count);
    }
  }, [plan.count]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const fail = useCallback((error) => showError(error && error.message ? error.message : t.GENERIC_ERROR), [showError]);
  // specs/payments/payment-link-lifecycle.md rule 63 — a refused creation or resize may have withdrawn the stay's links
  // first: the fiche re-reads its money and the card.
  const refused = useCallback((error) => {
    fail(error);
    if (error && error.status === 409 && onMoneyChanged) onMoneyChanged();
  }, [fail, onMoneyChanged]);

  const accept = useCallback((answer) => {
    onPlanChange(answer.installmentPlan);
    if (onMoneyChanged) onMoneyChanged();
  }, [onPlanChange, onMoneyChanged]);

  // Whatever else is about to change the plan first drops the count that was being gathered or sent.
  const abandonCount = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = null;
    sequence.current += 1;
    inFlight.current = false;
    setSettling(false);
  }, []);

  const sendCount = useCallback(async (count) => {
    timer.current = null;
    // Compared with the last count SENT, not the plan's: a reply still on its way must not hide a change of mind.
    if (count === lastSent.current) { setSettling(false); return; }
    const mine = ++sequence.current;
    lastSent.current = count;
    inFlight.current = true;
    try {
      const answer = await reservationsApi.putInstallments(reservationId, { count });
      if (mine !== sequence.current || timer.current !== null) return;
      setErrors({});
      accept(answer);
    } catch (error) {
      if (mine !== sequence.current || timer.current !== null) return;
      wanted.current = planRef.current.count;
      lastSent.current = planRef.current.count;
      setShown(planRef.current.count);
      refused(error);
    } finally {
      if (mine === sequence.current) { inFlight.current = false; if (timer.current === null) setSettling(false); }
    }
  }, [reservationId, accept, refused]);

  const aim = useCallback((count, delay = COUNT_DEBOUNCE_MS) => {
    wanted.current = count;
    setShown(count);
    setSettling(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => sendCount(count), delay);
  }, [sendCount]);

  const hasEdits = plan.installments.some((i) => i.dateEdited || i.amountEdited);
  const step = (delta) => {
    const next = Math.min(plan.maxCount, Math.max(plan.minCount, wanted.current + delta));
    if (next === wanted.current) return;
    if (hasEdits && timer.current === null && !inFlight.current) { setConfirmCount(next); return; }
    aim(next);
  };

  const create = async () => {
    abandonCount();
    setBusy(true);
    try {
      accept(await reservationsApi.putInstallments(reservationId, { count: DEFAULT_COUNT }));
    } catch (error) { refused(error); } finally { setBusy(false); }
  };

  const remove = async () => {
    abandonCount();
    setBusy(true);
    try {
      accept(await reservationsApi.deleteInstallments(reservationId));
      setErrors({});
    } catch (error) { fail(error); } finally { setBusy(false); }
  };

  const setError = (id, kind, error) => setErrors((prev) => ({ ...prev, [`${id}:${kind}`]: error }));
  const clearError = (id, kind) => setErrors((prev) => { const { [`${id}:${kind}`]: _gone, ...rest } = prev; return rest; });

  const onDate = async (installment, dueDate) => {
    setBusy(true);
    try {
      accept(await reservationsApi.putInstallments(reservationId, { dates: [{ id: installment.id, dueDate }] }));
      clearError(installment.id, 'date');
    } catch (error) {
      setError(installment.id, 'date', { message: error.message, value: dueDate });
    } finally { setBusy(false); }
  };

  const onAmount = async (installment, amount) => {
    setBusy(true);
    try {
      accept(await reservationsApi.putInstallments(reservationId, { amounts: [{ id: installment.id, amount }] }));
      clearError(installment.id, 'amount');
    } catch (error) {
      setError(installment.id, 'amount', { message: error.message, value: amount });
    } finally { setBusy(false); }
  };

  // Rule 57 — the last unpaid installment takes the shortfall back.
  const onRelease = async (installment) => {
    setBusy(true);
    try {
      accept(await reservationsApi.putInstallments(reservationId, { installmentId: installment.id, releaseAmount: true }));
      clearError(installment.id, 'amount');
    } catch (error) {
      setError(installment.id, 'amount', { message: error.message, value: null });
    } finally { setBusy(false); }
  };

  const onSend = async (installment) => {
    setBusy(true);
    try {
      const answer = await paymentsApi.sendInstallmentRequest(reservationId, installment.id);
      showSuccess(t.REQUEST_SENT(answer && answer.recipientEmail));
      if (onMoneyChanged) await onMoneyChanged();
    } catch (error) {
      fail(error);
      // specs/payments/payment-link-lifecycle.md rule 50 — the refusal booked the installment's payment on the server.
      if (isLinkAlreadyPaid(error) && onMoneyChanged) await onMoneyChanged();
    } finally { setBusy(false); }
  };

  const onCopy = async (installment) => {
    try {
      await navigator.clipboard.writeText(installment.linkUrl);
      showSuccess(t.LINK_COPIED);
    } catch { showError(installment.linkUrl); }
  };

  // specs/payments/mixed-method-payments.md rules 1, 12 — « Plusieurs moyens » sends the lines instead of one method.
  const markPaid = async ({ date, method, tenders, shortfall }) => {
    try {
      const body = tenders ? { paidDate: date, tenders, ...(shortfall ? { shortfall } : {}) } : { paidDate: date, method };
      accept(await reservationsApi.markInstallmentPaid(reservationId, markingId, body));
      setMarkingId(null);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message, field: error.field || null };
    }
  };

  const frozenOut = disabled || busy;
  useEffect(() => {
    const target = collect && planRef.current.installments.find((i) => i.number === collect.number && i.status !== 'paid');
    if (target && !disabled) setMarkingId(target.id);
    if (collect) onCollected();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- one request, one opening: only a new request opens the form
  }, [collect]);

  // ── No plan yet ───────────────────────────────────────────────────────────
  if (plan.installments.length === 0) {
    return (
      <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.5, p: { xs: 1.5, sm: 2 }, border: '1px solid', borderColor: 'divider', borderRadius: 2 }}>
        <Box sx={{ flex: 1, minWidth: 200 }}>
          <SettlementHeader plan={plan} />
          <Typography color="text.secondary">{t.PLAN_EMPTY_LABEL}</Typography>
          {(disabled ? t.PLAN_DIRTY : plan.reason) && (
            <Typography variant="caption" color="text.secondary">{disabled ? t.PLAN_DIRTY : plan.reason}</Typography>
          )}
        </Box>
        <Button variant="contained" disabled={frozenOut || !plan.canCreate} onClick={create} sx={{ minHeight: 44, textTransform: 'none' }}>
          {t.PLAN_CREATE}
        </Button>
      </Box>
    );
  }

  const atMin = shown <= plan.minCount;
  const atMax = shown >= plan.maxCount;
  const marking = plan.installments.find((i) => i.id === markingId) || null;

  return (
    <Box sx={{ p: { xs: 1.5, sm: 2 }, border: '1px solid', borderColor: 'divider', borderRadius: 2, bgcolor: 'background.paper', containerType: 'inline-size' }}>
      <Box
        sx={{
          display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 1.5, mb: 1.5,
          [HEADER_WIDE]: { flexDirection: 'row', alignItems: 'center' },
        }}
      >
        <SettlementHeader plan={plan} title={t.PLAN_TITLE} />
        <Box
          role="group"
          aria-label={t.STEPPER_LABEL}
          sx={{ display: 'inline-flex', alignItems: 'center', border: '1px solid', borderColor: 'divider', borderRadius: 2, overflow: 'hidden', userSelect: 'none', alignSelf: 'flex-start', [HEADER_WIDE]: { alignSelf: 'auto' } }}
        >
          <IconAction label={t.STEPPER_LESS} disabled={plan.countLocked || atMin || disabled || busy} onClick={() => step(-1)} sx={{ width: 44, height: 44, borderRadius: 0, touchAction: 'manipulation' }}>
            <RemoveIcon />
          </IconAction>
          <Typography component="output" aria-live="polite" sx={{ minWidth: 118, textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>
            {t.countLabel(shown)}
          </Typography>
          <IconAction label={t.STEPPER_MORE} disabled={plan.countLocked || atMax || disabled || busy} onClick={() => step(1)} sx={{ width: 44, height: 44, borderRadius: 0, touchAction: 'manipulation' }}>
            <AddIcon />
          </IconAction>
        </Box>
        {plan.countLocked
          ? <Typography variant="caption" color="text.secondary">{t.PLAN_FROZEN}</Typography>
          : (
            <Button color="inherit" disabled={frozenOut || settling} onClick={remove} sx={{ textTransform: 'none', textDecoration: 'underline', alignSelf: 'flex-start', minHeight: 44, [HEADER_WIDE]: { alignSelf: 'auto' } }}>
              {t.PLAN_DELETE}
            </Button>
          )}
      </Box>

      {disabled && <Alert severity="info" sx={{ mb: 1.5 }}>{t.PLAN_DIRTY}</Alert>}

      {confirmCount !== null && (
        <Alert
          severity="info"
          sx={{ mb: 1.5 }}
          action={(
            <Stack direction="row" spacing={0.5}>
              <Button size="small" variant="contained" onClick={() => { const next = confirmCount; setConfirmCount(null); aim(next, 0); }} sx={{ minHeight: 44, textTransform: 'none' }}>{t.RECOMPUTE_CONFIRM}</Button>
              <Button size="small" onClick={() => setConfirmCount(null)} sx={{ minHeight: 44, textTransform: 'none' }}>{t.RECOMPUTE_KEEP}</Button>
            </Stack>
          )}
        >
          {t.RECOMPUTE_WARNING(confirmCount)}
        </Alert>
      )}

      <Stack spacing={1}>
        {plan.deposit && <DepositRow deposit={plan.deposit} />}
        {plan.installments.map((installment) => (
          <React.Fragment key={installment.id}>
            <InstallmentRow
              installment={installment}
              arrivalDate={plan.arrivalDate}
              dateError={errors[`${installment.id}:date`]}
              amountError={errors[`${installment.id}:amount`]}
              busy={busy || settling}
              locked={disabled}
              canRequest={plan.canRequest}
              onDate={onDate}
              onAmount={onAmount}
              onSend={onSend}
              onCopy={onCopy}
              onPay={(i) => setMarkingId(i.id)}
              onRelease={onRelease}
              nextDue={nextDueKey === `installment-${installment.number}`}
            />
            {marking && marking.id === installment.id && (
              <PaymentMarkForm
                row={{ action: { kind: 'mark', split: { dueCents: Math.round(Number(installment.amount) * 100), methods: null, whole: true, noCaisse: true } } }}
                today={today}
                dateLabel={t.PAY_DATE_LABEL}
                methods={t.PAY_METHODS}
                formatAmountInput={formatAmountInput}
                onSubmit={markPaid}
                onCancel={() => setMarkingId(null)}
              />
            )}
          </React.Fragment>
        ))}
      </Stack>

      {plan.gap > 0 && (
        <Alert severity="warning" sx={{ mt: 1.5 }}>
          {t.GAP_LABEL} : <strong>{formatCurrency(plan.gap)}</strong>. {t.GAP_HELP}
        </Alert>
      )}

      <Box sx={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: '4px 20px', borderTop: '1px solid', borderColor: 'divider', mt: 1.5, pt: 1.5, color: 'text.secondary' }}>
        <Typography variant="body2">{plan.deposit ? t.FOOTER_TOTAL_PLAN : t.FOOTER_TOTAL} <strong>{formatCurrency(plan.total)}</strong></Typography>
        <Typography variant="body2">{t.FOOTER_PAID} <strong>{formatCurrency(plan.paid)}</strong></Typography>
        <Typography variant="body2">{t.FOOTER_REMAINING} <strong>{formatCurrency(plan.remaining)}</strong></Typography>
      </Box>
      {plan.arrivalRest > 0 && (
        <Typography variant="body2" sx={{ mt: 0.5, textAlign: 'right', fontWeight: 600 }}>
          {t.FOOTER_ARRIVAL_REST} <strong>{formatCurrency(plan.arrivalRest)}</strong>
        </Typography>
      )}
    </Box>
  );
}
