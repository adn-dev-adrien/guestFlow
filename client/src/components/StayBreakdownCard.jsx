/**
 * StayBreakdownCard — « Répartition des séjours » of « Canaux et séjours »
 * (specs/accounting/finance-channels-and-stays.md rule 15): the exercise's stays split by length, lead time or price
 * band, each row with its stays, its amount and its share. Every figure, share and caption is the server's
 * (`/finance/stay-profile`); the only local state is the chosen split.
 *
 * Props:
 *   data:     the stay profile payload { dimensions, totals, empty }
 *   loading?: boolean   the figures are being reloaded: a skeleton stands in
 */
import React, { useState } from 'react';
import { Box, Typography } from '@mui/material';
import EventBusyOutlinedIcon from '@mui/icons-material/EventBusyOutlined';
import Panel from './Panel';
import LoadingState from './LoadingState';
import EmptyState from './EmptyState';
import SegmentedSelect from './SegmentedSelect';
import ShareTable from './ShareTable';
import { formatCurrencyRounded, plural } from '../utils/formatters';
import { STAY_PROFILE_TEXT as T } from '../constants/stayProfile';

const money = (n) => (n == null ? '—' : formatCurrencyRounded(n));

export default function StayBreakdownCard({ data, loading = false }) {
  const [dimension, setDimension] = useState('length');
  if (loading || !data) {
    return <Panel label={T.breakdownPanel}><LoadingState variant="skeleton" rows={4} /></Panel>;
  }
  const dim = data.dimensions.find((d) => d.key === dimension) || data.dimensions[0];
  return (
    <Panel label={T.breakdownPanel}>
      <Box sx={{ mb: 1.5 }}>
        <SegmentedSelect
          label={T.dimensionLabel}
          maxSegments={3}
          options={data.dimensions.map((d) => ({ value: d.key, label: d.label }))}
          value={dim.key}
          onChange={setDimension}
        />
      </Box>
      {data.empty ? (
        <EmptyState icon={<EventBusyOutlinedIcon />} message={T.empty} py={3} />
      ) : (
        <ShareTable
          ariaLabel={`${T.breakdownPanel} — ${dim.label}`}
          labelHeader={dim.label}
          quantityHeader={T.stays}
          amountHeader={T.amount}
          shareHeader={T.share}
          formatAmount={money}
          rows={dim.rows.map((r) => ({
            key: r.key, label: r.label, quantity: r.count, amount: r.amount, share: r.countShare ?? 0,
          }))}
          total={{ quantity: data.totals.count, amount: data.totals.amount }}
        />
      )}
      <Typography variant="caption" component="p" color="text.secondary" sx={{ mt: 1, mb: 0 }}>
        {plural(data.totals.count, 'séjour')}, {T.notCancelled}. {dim.sourceLabel}.
      </Typography>
    </Panel>
  );
}
