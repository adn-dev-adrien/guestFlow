/**
 * QuoteSettlementBlock — the « Règlement » block of a devis fiche (specs/payments/quote-installments-switch.md rules 1-7).
 *
 * The switch « Proposer le paiement en plusieurs fois » and, when on, the number of installments (the shared `QuantityField` stepper, 2 to 6,
 * on the switch's line and right-aligned from `sm`, under it on mobile). Below: the note the server wrote, then the schedule the server computed
 * from the draft by the live quote (name, date, amount, transfer reference) — it follows the switch and the stepper before the save. Eligibility, schedule, names and notes are the server's; this component renders
 * and holds the draft of the two fields.
 *
 * Props:
 *   offered:        draft `quoteInstallmentsOffered` — null (follows the general setting) | 0 | 1
 *   count:          draft `quoteInstallmentsCount` — null (3) | 2…6
 *   onChange:       (patch: { quoteInstallmentsOffered?, quoteInstallmentsCount? }) => void
 *   paymentOffer:   the live quote's `paymentOffer` ({ full, installments, control }), else the saved devis's; null before the first quote
 *   generalOn:      the general setting, for a devis not saved yet (the live quote carries it)
 *   disabled:       the fiche is read-only
 */
import React, { useRef, useState } from 'react';
import { Box, FormControlLabel, Switch, Typography } from '@mui/material';
import QuantityField from '../QuantityField';
import FieldNote from '../FieldNote';
import { formatCurrency, displayDate } from '../../utils/formatters';

const MIN = 2;
const MAX = 6;
const DEFAULT = 3;
const NOTE_ID = 'quote-settlement-note';
const HOLD_SENTENCE = 'Tant que l’acompte n’est pas réglé, vos dates ne sont pas bloquées : elles restent disponibles et d’autres voyageurs peuvent les réserver.';

function ScheduleRows({ rows }) {
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: '1fr auto auto', columnGap: 2, rowGap: 0.5, mt: 1, fontVariantNumeric: 'tabular-nums' }}>
      {['Échéance', 'Date', 'Montant'].map((head, i) => (
        <Typography key={head} variant="caption" color="text.secondary" sx={{ fontWeight: 600, textAlign: i ? 'right' : 'left' }}>{head}</Typography>
      ))}
      {rows.map((row) => (
        <React.Fragment key={row.number}>
          <Typography variant="body2">{row.label}</Typography>
          <Typography variant="body2" sx={{ textAlign: 'right' }}>{displayDate(row.dueDate)}</Typography>
          <Typography variant="body2" sx={{ textAlign: 'right' }}>{formatCurrency(row.amount)}</Typography>
          {row.reference && (
            <Typography variant="caption" color="text.secondary" sx={{ gridColumn: '1 / -1', pb: 0.75, borderBottom: 1, borderColor: 'divider', overflowWrap: 'anywhere' }}>
              Libellé du virement : {row.reference}
            </Typography>
          )}
        </React.Fragment>
      ))}
    </Box>
  );
}

export default function QuoteSettlementBlock({ offered = null, count = null, onChange, paymentOffer = null, generalOn = false, disabled = false }) {
  const control = paymentOffer ? paymentOffer.control : null;
  const [clampNote, setClampNote] = useState('');
  const typed = useRef('');

  const on = offered == null ? (control ? control.on : Boolean(generalOn)) : Number(offered) === 1;
  const shownCount = Number(count) || (control ? control.count : DEFAULT);
  const open = !control || control.open;
  const greyed = Boolean(control) && !control.eligible;
  const locked = disabled || !open;
  const checked = on && !greyed;

  const commitCount = (next) => {
    const raw = typed.current.trim().replace(',', '.');
    typed.current = '';
    const n = Math.min(MAX, Math.max(MIN, Math.round(Number(next))));
    setClampNote(raw !== '' && Number.isFinite(Number(raw)) && Number(raw) !== n ? `Entre ${MIN} et ${MAX} échéances : ramené à ${n}.` : '');
    onChange({ quoteInstallmentsCount: n });
  };

  const schedule = paymentOffer && paymentOffer.installments;
  const fullLine = paymentOffer && paymentOffer.full ? (
    <Box sx={{ mt: 1 }}>
      <Typography variant="body2">Paiement intégral : {formatCurrency(paymentOffer.full.amount)} jusqu'au {displayDate(paymentOffer.full.dueDate)}</Typography>
      {paymentOffer.full.reference && <Typography variant="caption" color="text.secondary">Libellé du virement : {paymentOffer.full.reference}</Typography>}
    </Box>
  ) : null;
  let body = null;
  if (!open) body = null;
  else if (greyed) body = fullLine;
  else if (!control) body = null;
  else if (checked && schedule) {
    body = (
      <>
        <ScheduleRows rows={schedule} />
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>Mention imprimée sur le devis</Typography>
        <Typography variant="body2">{HOLD_SENTENCE}</Typography>
      </>
    );
  } else body = fullLine;

  return (
    <Box data-testid="quote-settlement" sx={{ mb: 2 }}>
      <Typography variant="subsectionHeader" component="h3" sx={{ mb: 1 }}>Règlement</Typography>
      <Box sx={{ display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, alignItems: { xs: 'flex-start', sm: 'center' }, justifyContent: 'space-between', gap: 1 }}>
        <FormControlLabel
          control={(
            <Switch
              checked={checked}
              onChange={(e) => { if (!greyed && !locked) onChange({ quoteInstallmentsOffered: e.target.checked ? 1 : 0 }); }}
              disabled={locked}
              slotProps={{ input: { 'aria-disabled': greyed || locked, 'aria-describedby': NOTE_ID } }}
              sx={greyed ? { opacity: 0.5 } : undefined}
            />
          )}
          label="Proposer le paiement en plusieurs fois"
          sx={{ minHeight: 44, m: 0 }}
        />
        {checked && !locked && (
          <QuantityField
            label="Nombre d’échéances"
            min={MIN}
            max={MAX}
            value={shownCount}
            onCommit={commitCount}
            commitUntouched={false}
            decrementLabel="Une échéance de moins"
            incrementLabel="Une échéance de plus"
            helperText={clampNote || undefined}
            slotProps={{ htmlInput: { onInput: (e) => { typed.current = e.target.value; } } }}
            sx={{ width: 180, flexShrink: 0 }}
          />
        )}
      </Box>
      {control && control.note && <FieldNote flush id={NOTE_ID}>{control.note}</FieldNote>}
      {body}
    </Box>
  );
}
