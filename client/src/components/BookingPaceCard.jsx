/**
 * BookingPaceCard — « Réservations à venir, à date » of the Suivi financier
 * (specs/pricing/booking-pace-readability.md): one answer (ahead of / behind last year at the same date),
 * one cumulative curve, one bullet row per month and the 7 / 30 days pickup. A month tapped opens the
 * list of its stays under the card's figures; the answer and the curve never change. Every sentence, tone,
 * figure, aria label and curve point comes from `/finance/pace`; the card only formats numbers with their unit.
 * Feature-local.
 *
 * Props:
 *   propertyId:      string   the page's logement filter ('' = all)
 *   refreshKey:      number   bumped by the page's refresh action
 *   horizon:         'fy' | 'rolling'   kept in the URL by the page (`pace=`)
 *   onHorizonChange: (horizon) => void
 *   onOpenReservation: (id) => void   a line of a month's list
 */
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Box, Card, CardContent, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import LoadingState from './LoadingState';
import ErrorAlert from './ErrorAlert';
import YearOverYearBadge from './YearOverYearBadge';
import PaceCurveChart from './PaceCurveChart';
import PaceMonthRows from './PaceMonthRows';
import PaceMonthStays from './PaceMonthStays';
import { formatCurrencyRounded } from '../utils/formatters';
import { financeApi } from '../services/financeApi';
import useLatestRequest from '../hooks/useLatestRequest';
import { chart } from '../utils/chartColors';

const METRICS = [
  { value: 'nights', label: 'Nuits' },
  { value: 'reservations', label: 'Réservations' },
  { value: 'revenue', label: 'CA des nuits' },
];

const CAPTIONS = {
  reservations: "Une réservation compte dans son mois d'arrivée.",
  nights: 'Chaque nuit compte dans le mois où elle tombe.',
  revenue: "CA des nuits : le total de séjour réparti sur ses nuits, au prix de chaque nuit. Ce n'est pas le « Revenu par mois », qui suit la date d'encaissement.",
};

const NUMBER = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const THOUSANDS = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const plural = (n, one, many) => `${NUMBER.format(n)} ${Math.abs(n) > 1 ? many : one}`;

export function paceFormatters(metric) {
  const formatValue = (v) => {
    if (metric === 'revenue') return formatCurrencyRounded(v);
    return metric === 'nights' ? plural(v, 'nuit', 'nuits') : plural(v, 'réservation', 'réservations');
  };
  const formatShort = (v) => (metric === 'revenue' && Math.abs(v) >= 1000 ? `${THOUSANDS.format(v / 1000)} k` : NUMBER.format(v));
  return { formatValue, formatShort };
}

const signed = (v, format) => `${v < 0 ? '−' : '+'}${format(Math.abs(v))}`;

const SWITCH_SX = { '& .MuiToggleButton-root': { textTransform: 'none', px: 1.5, minHeight: 36, '@media (pointer: coarse)': { minHeight: 44 } } };

function PickupChip({ label, figure, formatValue }) {
  return (
    <Box sx={{ flex: '1 1 0', minWidth: 170, border: 1, borderColor: 'divider', borderRadius: '10px', px: 1.5, py: 1 }}>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Box sx={{ fontWeight: 700, fontSize: '1.05rem', fontVariantNumeric: 'tabular-nums' }}>
        {signed(figure.current, formatValue)}
        {figure.lastYear != null && (
          <Box component="span" sx={{ fontWeight: 400, fontSize: 12.5, color: 'text.secondary' }}> · l'an dernier {signed(figure.lastYear, formatValue)}</Box>
        )}
      </Box>
    </Box>
  );
}

function LegendItem({ swatch, label }) {
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>
      <Box component="span" sx={{ width: 11, height: 11, borderRadius: '3px', ...swatch }} />{label}
    </Box>
  );
}

export default function BookingPaceCard({ propertyId, refreshKey, horizon = 'fy', onHorizonChange, onOpenReservation }) {
  const [metric, setMetric] = useState('nights');
  const [paceAnswer, setPaceAnswer] = useState(null);
  const [horizons, setHorizons] = useState(null);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState(null);
  const [monthAnswer, setMonthAnswer] = useState({ key: null, data: null, error: false });
  const beginPace = useLatestRequest();
  const beginMonth = useLatestRequest();
  const panelId = useId();
  const rowsBox = useRef(null);

  const paceKey = `${propertyId}|${metric}|${horizon}`;
  const monthKey = `${selected}|${propertyId}|${metric}`;
  const pace = paceAnswer && paceAnswer.key === paceKey ? paceAnswer.data : null;
  const month = monthAnswer.key === monthKey ? monthAnswer : { data: null, error: false };

  const load = useCallback(async () => {
    const current = beginPace();
    try {
      setError(null);
      const data = await financeApi.getFinancePace({ propertyId, metric, horizon });
      if (current()) {
        setPaceAnswer({ key: paceKey, data });
        setHorizons(data.horizons);
      }
    } catch (err) {
      if (current()) setError((err && err.error) || 'Impossible de charger les réservations à date.');
    }
  }, [propertyId, metric, horizon, refreshKey]);

  const loadMonth = useCallback(async () => {
    const current = beginMonth();
    if (!selected) return;
    try {
      const data = await financeApi.getFinancePaceMonth(selected, { propertyId, metric });
      if (current()) setMonthAnswer({ key: monthKey, data, error: false });
    } catch {
      if (current()) setMonthAnswer({ key: monthKey, data: null, error: true });
    }
  }, [selected, propertyId, metric, refreshKey]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { loadMonth(); }, [loadMonth]);
  useEffect(() => { setSelected(null); }, [horizon]);

  const { formatValue, formatShort } = paceFormatters(metric);
  const focusMonth = (m) => rowsBox.current?.querySelector(`[data-month="${m}"]`)?.focus();
  const selectMonth = (next) => {
    setMonthAnswer({ key: null, data: null, error: false });
    setSelected((current) => (current === next ? null : next));
    focusMonth(next); // Safari gives a clicked button no focus
  };
  const retryMonth = () => {
    setMonthAnswer({ key: null, data: null, error: false });
    loadMonth();
  };
  const closeList = () => {
    focusMonth(selected);
    setSelected(null);
  };
  const hasLastYearLine = pace && pace.curve.points.some((p) => p.lastYear != null);

  return (
    <Card>
      <CardContent>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 1.5, flexWrap: 'wrap' }}>
          <Box>
            <Typography variant="sectionHeader">Réservations à venir, à date</Typography>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
              Comparées à l'an dernier à la même date · un mois touché ouvre la liste de ses séjours
            </Typography>
          </Box>
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
            {horizons && (
              <ToggleButtonGroup exclusive size="small" value={horizon} aria-label="Horizon" onChange={(_, next) => { if (next) onHorizonChange(next); }} sx={SWITCH_SX}>
                {horizons.map((h) => <ToggleButton key={h.kind} value={h.kind}>{h.label}</ToggleButton>)}
              </ToggleButtonGroup>
            )}
            <ToggleButtonGroup exclusive size="small" value={metric} aria-label="Mesure" onChange={(_, next) => { if (next) setMetric(next); }} sx={SWITCH_SX}>
              {METRICS.map((m) => <ToggleButton key={m.value} value={m.value}>{m.label}</ToggleButton>)}
            </ToggleButtonGroup>
          </Box>
        </Box>

        {error && <ErrorAlert message={error} onRetry={load} sx={{ mt: 2 }} />}
        {!error && !pace && <LoadingState py={4} />}
        {!error && pace && (
          <>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>{pace.horizon.label}</Typography>
            <Box sx={{ fontSize: 17, fontWeight: 600, lineHeight: 1.4, display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
              <span data-testid="pace-answer-title">{pace.answer.title}</span>
              <YearOverYearBadge change={pace.answer.change} />
            </Box>
            {pace.answer.text && <Box sx={{ fontSize: 14, lineHeight: 1.5, color: 'text.secondary', mt: 0.25 }}>{pace.answer.text}</Box>}
            {pace.answer.notice && (
              <Box sx={{ bgcolor: 'info.soft', color: 'info.text', borderRadius: '10px', px: 1.5, py: 1, fontSize: 13, mt: 1 }}>
                {pace.answer.notice}
              </Box>
            )}
            <Box sx={{ mt: 1.5 }}>
              <PaceCurveChart curve={pace.curve} formatValue={formatValue} formatShort={formatShort} ariaLabel={`${pace.answer.title}. ${pace.answer.text}`} />
              <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', fontSize: 12, color: 'text.secondary', mt: 0.5 }}>
                <LegendItem swatch={{ bgcolor: chart.current, height: 3 }} label="Cette année, réservé à date" />
                {hasLastYearLine && <LegendItem swatch={{ borderTop: `2px dashed ${chart.lastYearEdge}`, height: 0, borderRadius: 0 }} label="L'an dernier, même calendrier" />}
                <LegendItem swatch={{ bgcolor: chart.today, width: 3 }} label="Aujourd'hui" />
              </Box>
            </Box>

            {/* The open list follows the bars it explains: before the pickup chips on a phone, full width under both from `md`. */}
            <Box sx={{ display: 'flex', flexDirection: { xs: 'column', md: 'row' }, flexWrap: { md: 'wrap' }, gap: { xs: 1.5, md: 3 }, mt: 2, alignItems: { md: 'flex-start' } }}>
              <Box ref={rowsBox} sx={{ flex: { md: '1 1 0' }, minWidth: 0 }}>
                <PaceMonthRows months={pace.months} selected={selected} panelId={panelId} onSelectMonth={selectMonth} />
                <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', fontSize: 12, color: 'text.secondary', mt: 0.75, px: 0.75 }}>
                  <LegendItem swatch={{ bgcolor: chart.lastYear, opacity: 0.6 }} label="L'an dernier, au final" />
                  <LegendItem swatch={{ bgcolor: chart.current }} label="Réservé à date" />
                  {pace.comparable && <LegendItem swatch={{ bgcolor: chart.value, width: 3 }} label="L'an dernier à la même date" />}
                </Box>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1, px: 0.75 }}>{CAPTIONS[metric]}</Typography>
              </Box>
              {selected && (
                <Box sx={{ order: { md: 1 }, flexBasis: { md: '100%' }, minWidth: 0 }}>
                  <PaceMonthStays id={panelId} stays={month.data} error={month.error} onRetry={retryMonth} onClose={closeList} onOpenReservation={onOpenReservation} />
                </Box>
              )}
              <Box sx={{ display: 'flex', flexDirection: { xs: 'column', sm: 'row', md: 'column' }, gap: 1.25, width: { md: 250 }, flexShrink: 0 }}>
                <PickupChip label="Pris ces 7 derniers jours" figure={pace.pickup.last7} formatValue={formatValue} />
                <PickupChip label="Pris ces 30 derniers jours" figure={pace.pickup.last30} formatValue={formatValue} />
              </Box>
            </Box>
          </>
        )}
      </CardContent>
    </Card>
  );
}
