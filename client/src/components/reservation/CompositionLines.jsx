/**
 * CompositionLines — the per-part detail of a composed stay, drawn from the server's `quote.composition`
 * (specs/reservations/domain-privatization.md rules 16, 18). Generic: it knows nothing of the plugin that
 * composed the stay — it renders the lines, tax rows and information lines it is given, no arithmetic.
 *
 * Props:
 *   composition   { lines: [{ key, label, detail, amount, tag, kind?, propertyId?, offered? }], touristTax: { perProperty: [{ propertyId, label, detail, amount }] }, info: [string] }
 *   struck        true under a negotiated accommodation price: the detail stays visible, struck through (rule 16)
 *   onToggleExtraGuestsOffered?  (propertyId, next) => void — offers / bills the extra-guest surcharge row of a property (composed-stay-solo-parity rule 5quater)
 */
import React from 'react';
import { Box, Typography } from '@mui/material';
import StatusBadge from '../StatusBadge';
import ExtraGuestRow from '../ExtraGuestRow';
import { formatCurrency } from '../../utils/formatters';

const TAG_STATUS = { 'Occupé': 'success', 'Bloqué seulement': 'neutral', Appoint: 'info' };

function Row({ label, detail, amount, tag, struck }) {
  return (
    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 1 }}>
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="body2" component="div" sx={{ overflowWrap: 'anywhere', ...(struck ? { textDecoration: 'line-through', color: 'text.secondary' } : {}) }}>
          {label}
          {tag && <Box component="span" sx={{ ml: 1 }}><StatusBadge status={TAG_STATUS[tag] || 'neutral'} label={tag} /></Box>}
        </Typography>
        {detail && <Typography variant="caption" color="text.secondary" sx={{ display: 'block', overflowWrap: 'anywhere' }}>{detail}</Typography>}
      </Box>
      <Typography variant="body2" sx={{ fontWeight: 600, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', ...(struck ? { textDecoration: 'line-through', color: 'text.secondary' } : {}) }}>
        {formatCurrency(Number(amount || 0))}
      </Typography>
    </Box>
  );
}

export default function CompositionLines({ composition, struck = false, onToggleExtraGuestsOffered = null }) {
  const lines = (composition && composition.lines) || [];
  const taxRows = (composition && composition.touristTax && composition.touristTax.perProperty) || [];
  const info = (composition && composition.info) || [];
  if (!lines.length && !taxRows.length && !info.length) return null;
  return (
    <Box data-testid="composition-lines" sx={{ display: 'grid', gap: 1 }}>
      {lines.map((line) => (line.kind === 'extraGuests' && !struck ? (
        <ExtraGuestRow
          key={line.key}
          divider={false}
          label={line.label}
          caption={line.detail}
          amount={line.amount}
          offered={Boolean(line.offered)}
          onToggleOffered={onToggleExtraGuestsOffered ? () => onToggleExtraGuestsOffered(line.propertyId, !line.offered) : null}
        />
      ) : <Row key={line.key} label={line.label} detail={line.detail} amount={line.amount} tag={line.tag} struck={struck} />))}
      {taxRows.map((row) => (
        <Row key={`tax-${row.propertyId}`} label={row.label} detail={row.detail} amount={row.amount} />
      ))}
      {info.map((text) => <Typography key={text} variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{text}</Typography>)}
    </Box>
  );
}
