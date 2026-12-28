/**
 * PaymentLedger — the « Paiements » ledger of a booking fiche (reservation fiche, session fiche): the server's
 * `ledger.rows` drawn by `LedgerList`, with what sits around a row — the amount pencil (editor, locked reason,
 * folded detail), the state badge, « Encaisser » + `PaymentMarkForm`, « Modifier » and « Encaisser » on a
 * split settlement, the reconciliation badge, the payment-link actions, the row's warnings, lines and note.
 * specs/resources/outside-booking-fiche-page.md rules 22, 27-28; rows contract: specs/payments/reservation-payment-ledger.md.
 *
 * It computes nothing: every row, state, amount, action and refusal comes from the server. It owns no write —
 * each one is a callback that returns the server's answer. What only a reservation has (échéancier, caution,
 * pénalité, complements, platform statement) stays in the host, through the `render*` slots.
 *
 * The open panel and the folded details live in `usePaymentLedgerPanels()` (called by the host, which needs
 * `close()` after its own writes) and are handed in as `panels`.
 *
 * Props:
 *   rows, closing, nextDueKey, formatAmount, footer   as `LedgerList`
 *   panels                  result of `usePaymentLedgerPanels()`
 *   today                   `YYYY-MM-DD`, the default date of a mark
 *   locked?                 boolean — the amounts are read-only (a reason shows instead of the editor); « Renvoyer » hidden
 *   lockedReason?           string — what the locked panel says when the row has no reason of its own
 *   onAction(row)           every action but « Encaisser » (undo, refund, closeObligation, deleteRefund…)
 *   onSubmitMark(row, values) → { ok, error?, field? }   the « Encaisser » form's submit
 *   markFormProps?(row)     extra `PaymentMarkForm` props (`checkPayout`, `previousDate`, `dateLabel`)
 *   onCheckAmount(rowKey, raw) → answer   server check of an amount typed in the editor
 *   onApplyAmount(formPatch)             apply the checked answer (or a `reset.patch`)
 *   onRefundFromAmount?(refund)          a lowered amount that leaves an overpayment to refund
 *   amountLabelFor?(row)    label of the editor field (default « Montant (€) »)
 *   renderPanel?(row, panels)            panels the host owns (`kind` other than mark / locked / edit)
 *   foldable?(row, { groupFirst }) → boolean   the row has a detail folded behind « Détail »
 *   renderFold?(row, { groupFirst })     the folded detail
 *   renderPenalties?(row)                host lines drawn before the note (pénalités) or null
 *   onResend?(type), onWithdraw?(withdraw), onSettle?(linkId, outcome, action)   payment-link actions
 *   onModifySettlement?(settlementId, values, closeSplit), onCollectRemainder?(remainder, values, closeSplit)
 *                           split settlements; the host calls `closeSplit()` once its write is done
 *   renderBefore?           node drawn above the list (échéancier summary)
 *
 * A paid row of a direct stay carries `row.invoice` (the server's, stay-invoices rule 15): the `ledger.invoice` slot draws it under the row.
 */
import React, { useEffect, useState } from 'react';
import { Box, Button, Typography } from '@mui/material';
import LedgerList from '../LedgerList';
import LedgerAmountEditor from '../LedgerAmountEditor';
import StatusBadge from '../StatusBadge';
import PaymentMarkForm from '../reservation/PaymentMarkForm';
import { BankTranches } from '../reservation/BankTranches';
import Slot from '../../plugins/sdk/Slot';
import { TENDER_TEXTS } from '../../constants/tenderMethods';
import { formatAmountInput } from '../../utils/formatters';

const linkButtonSx = { minHeight: 44, textTransform: 'none' };

export default function PaymentLedger({
  rows,
  closing = null,
  nextDueKey = null,
  formatAmount,
  footer = null,
  panels,
  today,
  locked = false,
  lockedReason = '',
  onAction,
  onSubmitMark,
  markFormProps = () => ({}),
  onCheckAmount,
  onApplyAmount,
  onRefundFromAmount = () => {},
  amountLabelFor = () => 'Montant (€)',
  renderPanel: renderHostPanel = () => null,
  foldable = () => false,
  renderFold = () => null,
  renderPenalties = () => null,
  onResend,
  onWithdraw,
  onSettle,
  onModifySettlement,
  onCollectRemainder,
  renderBefore = null,
}) {
  const { panel, setPanel, folds, toggleFold, close } = panels;
  // Rules 17, 20, 41 — the inline form under a recorded split payment: { rowKey, kind: 'modify' | 'remainder', settlementId?, target? }.
  const [splitPanel, setSplitPanel] = useState(null);
  const closeSplit = () => setSplitPanel(null);
  // The host may ask for the form of a reste (« Encaisser » of the summary): `{ key, kind: 'remainder', target }`, handed over to the split panel.
  useEffect(() => {
    if (!panel || panel.kind !== 'remainder') return;
    setSplitPanel({ rowKey: panel.key, kind: 'remainder', target: panel.target });
    setPanel(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `setPanel` is a state setter; the panel is handed over once
  }, [panel]);

  const handleAction = (row) => {
    const action = row.action || {};
    if (action.kind === 'mark') { setPanel({ key: row.key, kind: 'mark' }); return undefined; }
    // payment-row-status rule 2 — a paid row's « Modifier » opens the form of the settlement it carries.
    if (action.kind === 'modify') {
      const [settlement] = (row.split && row.split.settlements) || [];
      if (settlement && settlement.edit) setSplitPanel({ rowKey: row.key, kind: 'modify', settlementId: settlement.id });
      return undefined;
    }
    return onAction(row);
  };

  const handleAmountClick = (row) => {
    const mode = row.amountEdit?.mode;
    // Review of #727 (M1) — on a past, locked fiche the amounts and the split are read-only; only the
    // marks stay. The complement detail still unfolds.
    // specs/platforms/platform-statement-after-payout.md rule 1 — the platform's statement stays open on a locked fiche.
    if (locked && mode !== 'complement' && !(mode === 'statement' && row.amountEdit?.correctable)) { setPanel({ key: row.key, kind: 'locked', reason: lockedReason }); return; }
    if (mode === 'complement') { toggleFold(row.key); return; }
    if (mode === 'statement') { setPanel({ key: row.key, kind: 'statement' }); return; }
    if (mode === 'locked') { setPanel({ key: row.key, kind: 'locked' }); return; }
    setPanel({ key: row.key, kind: 'edit' });
  };

  const linkActions = (link) => (
    <>
      {link.withdraw && onWithdraw && (
        <Button size="small" variant="text" onClick={() => onWithdraw(link.withdraw)} sx={linkButtonSx}>
          {link.withdraw.label}
        </Button>
      )}
      {link.settle && onSettle && ['stay', 'refunded'].filter((outcome) => link.settle[outcome]).map((outcome) => (
        <Button key={outcome} size="small" variant="text" onClick={() => onSettle(link.settle.linkId, outcome, link.settle[outcome])} sx={linkButtonSx}>
          {link.settle[outcome].label}
        </Button>
      ))}
    </>
  );

  // Rule 30 — one block per settlement (its lines, the caisse, the shortfall), « Modifier », and the reste.
  const renderSplit = (row) => {
    const split = row.split;
    if (!split || !Array.isArray(split.settlements) || split.settlements.length === 0) return null;
    // Audit R34-C-L1 — a panel left open on a settlement or a reste the row no longer has (undone meanwhile) is closed.
    const pointed = splitPanel && splitPanel.rowKey === row.key ? splitPanel : null;
    const stillThere = pointed && (pointed.kind === 'modify'
      ? split.settlements.some((s) => s.id === pointed.settlementId && s.edit)
      : (split.remainders || []).some((r) => `${r.targetKind}:${r.targetKey}` === pointed.target));
    const open = stillThere ? pointed : null;
    return (
      <Box sx={{ mt: 0.5, display: 'grid', gap: 1 }} data-split-row={row.key}>
        {split.settlements.map((s) => (
          <Box key={s.id} data-settlement={s.id}>
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
              {/* payment-row-status — one settlement: its date is already the row's badge, never said twice. */}
              {split.settlements.length > 1 ? <Typography variant="body2" color="text.secondary">{s.label}</Typography> : <span />}
              {s.edit && !open && !(row.action?.kind === 'modify' && split.settlements.length === 1) && (
                <Button size="small" variant="text" onClick={() => setSplitPanel({ rowKey: row.key, kind: 'modify', settlementId: s.id })} sx={linkButtonSx}>
                  {TENDER_TEXTS.modify}
                </Button>
              )}
            </Box>
            {open && open.kind === 'modify' && open.settlementId === s.id ? (
              <PaymentMarkForm
                row={{ key: row.key, action: {} }}
                mode="modify"
                split={{ dueCents: s.edit.dueCents, methods: split.methods, whole: s.edit.whole, noCaisse: s.edit.noCaisse }}
                initialTenders={s.edit.tenders}
                initialShortfallKind={s.edit.shortfallKind}
                initialDate={s.paidDate}
                previousDate={s.paidDate}
                today={today}
                dateLabel="Perçu le"
                formatAmountInput={formatAmountInput}
                onCancel={closeSplit}
                onSubmit={({ date, tenders, shortfall }) => onModifySettlement(s.id, { date, tenders, shortfall }, closeSplit)}
              />
            ) : (
              (s.lines.length > 0 || s.shortfall) && <Box component="ul" sx={{ m: 0, pl: 2.25, color: 'text.secondary', fontSize: '0.8125rem', fontVariantNumeric: 'tabular-nums' }}>
                {s.lines.map((l) => (
                  <li key={l.label}>
                    {l.label}
                    {l.internal && <Box component="span" sx={{ ml: 1, color: 'warning.text', fontWeight: 600 }}>{TENDER_TEXTS.internalTag}</Box>}
                  </li>
                ))}
                {s.shortfall && <Box component="li" sx={{ color: 'warning.text' }}>{s.shortfall.label}</Box>}
              </Box>
            )}
          </Box>
        ))}
        {(split.overpaid || []).map((o) => (
          <Typography key={o.label} variant="body2" sx={{ p: 1.25, borderRadius: 1.5, bgcolor: 'warning.soft', color: 'warning.text', fontWeight: 600 }}>
            {o.label}
          </Typography>
        ))}
        {(split.remainders || []).map((r, index) => {
          const key = `${r.targetKind}:${r.targetKey}`;
          return open && open.kind === 'remainder' && open.target === key ? (
            <PaymentMarkForm
              key={key}
              row={{ key: row.key, action: {} }}
              mode="remainder"
              split={{ dueCents: r.dueCents, methods: split.methods }}
              today={today}
              dateLabel="Perçu le"
              formatAmountInput={formatAmountInput}
              onCancel={closeSplit}
              onSubmit={({ date, tenders, shortfall }) => onCollectRemainder(r, { date, tenders, shortfall }, closeSplit)}
            />
          ) : (
            <Box key={key} sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 1, p: 1.25, borderRadius: 1.5, bgcolor: 'warning.soft' }}>
              <Typography variant="body2" sx={{ fontWeight: 600, color: 'warning.text' }}>{r.label}</Typography>
              {!open && (
                <Button variant={row.key === nextDueKey && index === 0 && row.action?.kind !== 'mark' ? 'contained' : 'outlined'} onClick={() => setSplitPanel({ rowKey: row.key, kind: 'remainder', target: key })} sx={{ minHeight: 44, borderRadius: 999, textTransform: 'none' }}>
                  Encaisser
                </Button>
              )}
            </Box>
          );
        })}
      </Box>
    );
  };

  const renderDetailRest = (row) => {
    const d = row.detail || {};
    const bits = [];
    if (d.commission) bits.push(<span key="c">{d.commission}</span>);
    if (d.hint) bits.push(<span key="h">{d.hint}</span>);
    if (d.link) bits.push(<span key="l">{d.link.label}</span>);
    if (d.pending) bits.push(<span key="p">{d.pending}</span>);
    const warnings = d.warnings || [];
    const lines = d.lines || [];
    const otherLinks = d.otherLinks || [];
    const penalties = renderPenalties(row);
    const groupFirst = row.state === 'paid-group' && rows.find((r) => r.state === 'paid-group')?.key === row.key;
    const foldableRow = Boolean(d.slot) || row.state === 'paid-group';
    const hasFold = foldable(row, { groupFirst });
    if (bits.length === 0 && warnings.length === 0 && lines.length === 0 && !penalties && !d.reconciliation && !d.note && !row.bankTranches && !row.invoice && !hasFold && !d.link?.resend && !d.request && !d.link?.withdraw && !d.link?.settle && otherLinks.length === 0) return null;
    const open = folds.has(row.key);
    return (
      <Box sx={{ mt: 0.5 }}>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, columnGap: 1.25, alignItems: 'center', color: 'text.secondary', fontSize: '0.8125rem' }}>
          {bits.map((b, i) => <React.Fragment key={b.key}>{i > 0 && <span aria-hidden>·</span>}{b}</React.Fragment>)}
          {d.link?.resend && !locked && (
            <Button size="small" variant="text" onClick={() => onResend(d.link.resend.type)} sx={linkButtonSx}>
              {d.link.resend.label}
            </Button>
          )}
          {d.request && !locked && (
            <Button size="small" variant="text" onClick={() => onResend(d.request.type)} sx={linkButtonSx}>
              {d.request.label}
            </Button>
          )}
          {d.link && linkActions(d.link)}
          {d.reconciliation && <StatusBadge status={d.reconciliation.tone === 'done' ? 'success' : 'warning'} label={d.reconciliation.label} />}
          {warnings.map((w) => <StatusBadge key={w.label} status="warning" label={w.label} wrap />)}
          {foldableRow && hasFold && (
            <Button size="small" variant="text" onClick={() => toggleFold(row.key)} aria-expanded={open} sx={linkButtonSx}>
              {open ? 'Masquer le détail' : 'Détail'}
            </Button>
          )}
        </Box>
        {otherLinks.map((l) => (
          <Box key={(l.withdraw || l.settle || {}).linkId || l.label} sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 1.25, alignItems: 'center', color: 'text.secondary', fontSize: '0.8125rem' }}>
            <span>{l.label}</span>
            {linkActions(l)}
          </Box>
        ))}
        {lines.map((l) => <Typography key={l} variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{l}</Typography>)}
        {penalties}
        {d.note && <Typography variant="caption" color="text.secondary" sx={{ fontStyle: 'italic' }}>{d.note}</Typography>}
        <BankTranches row={row} />
        {row.invoice && <Slot name="ledger.invoice" row={row} />}
        {open && renderFold(row, { groupFirst })}
      </Box>
    );
  };

  const renderDetail = (row) => {
    const splitBlock = renderSplit(row);
    const rest = renderDetailRest(row);
    if (!splitBlock) return rest;
    return <Box>{splitBlock}{rest}</Box>;
  };

  const renderRowPanel = (row) => {
    if (!panel || panel.key !== row.key || panel.kind === 'remainder') return null;
    if (panel.kind === 'mark') {
      return (
        <PaymentMarkForm
          row={row}
          today={today}
          dateLabel={row.action?.dateLabel || 'Perçu le'}
          onSubmit={(values) => onSubmitMark(row, values)}
          onCancel={close}
          formatAmountInput={formatAmountInput}
          {...markFormProps(row)}
        />
      );
    }
    if (panel.kind === 'locked') {
      return (
        <Box sx={{ mt: 1.25, p: 1.25, borderRadius: 1.5, bgcolor: 'background.default', display: 'grid', gap: 1 }}>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>{panel.reason || row.amountEdit?.reason}</Typography>
          <Box><Button variant="text" onClick={close} sx={linkButtonSx}>Fermer</Button></Box>
        </Box>
      );
    }
    if (panel.kind !== 'edit') return renderHostPanel(row, panels);
    const edit = row.amountEdit || {};
    return (
      <LedgerAmountEditor
        label={amountLabelFor(row)}
        initialValue={row.amount == null ? '' : formatAmountInput(row.amount)}
        help={edit.reason || edit.help || ''}
        onCheck={(raw) => onCheckAmount(row.key, raw)}
        onApply={(answer) => { onApplyAmount(answer.formPatch || {}); close(); }}
        onCancel={close}
        onRefund={(refund) => { close(); onRefundFromAmount(refund); }}
        extraActions={edit.reset ? (
          <Button variant="text" onClick={() => { onApplyAmount(edit.reset.patch); close(); }} sx={linkButtonSx}>
            {edit.reset.label}
          </Button>
        ) : null}
      />
    );
  };

  return (
    <>
      {renderBefore}
      <LedgerList
        rows={rows}
        closing={closing}
        formatAmount={formatAmount}
        onAction={handleAction}
        onAmountClick={handleAmountClick}
        renderDetail={renderDetail}
        renderPanel={renderRowPanel}
        openKey={panel ? panel.key : null}
        nextDueKey={nextDueKey}
        footer={footer}
      />
    </>
  );
}
