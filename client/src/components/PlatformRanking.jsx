/**
 * PlatformRanking — « Classement par exercice » of « Canaux et séjours »
 * (specs/accounting/platform-monthly-nights-and-revenue.md rules 16 and 16b, measures of specs/accounting/finance-channels-and-stays.md rule 13). At the top, the year view: one stacked
 * column per exercise shown (oldest left), each segment a platform's cumulative total, the part of the
 * current exercise not yet over hatched; axis only, no figure on it (the groups below carry them, rule 14).
 * Then one group per exercise, newest first: its total in the measure and its change against the previous
 * exercise, and the platforms ranked inside, each with a share bar in its colour, the whole percent and
 * the change of share in points. The « 1 exercice · 2 · Tous » switch asks the server for more or fewer
 * groups. Ranks, shares, changes and series are the server's; nothing is summed or sorted here.
 * Feature-local: the group/row shape exists nowhere else.
 *
 * Props:
 *   ranking:  { series, exercises, yearView }   server payload
 *   measure:  'nights' | 'stays' | 'net' | 'basket'   « Panier moyen » has no cumulative view and no share column (an average has no share)
 *   shown:    '1' | '2' | 'all'                 the switch's value
 *   onShown:  (value) => void
 *   loading?: boolean                       the panels' figures are being reloaded: a skeleton stands in
 */
import React from 'react';
import { Box, Typography, useMediaQuery } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import {
  BarChart, Bar, XAxis, YAxis, ResponsiveContainer, CartesianGrid, Rectangle,
} from 'recharts';
import Panel from './Panel';
import LoadingState from './LoadingState';
import SegmentedSelect from './SegmentedSelect';
import YearOverYearBadge from './YearOverYearBadge';
import { HatchDefs, Legend, hatchSwatch } from './PlatformMonthlyChart';
import { chart as c } from '../utils/chartColors';
import {
  formatMeasure, formatAxis, longExercise, shortExercise,
} from '../utils/platformMonthlyFormat';
import { PLATFORM_MONTHLY_TEXT as T, RANK_SHOWN } from '../constants/platformMonthly';

const SUBJECTS = { nights: 'en nuits', stays: 'en séjours', net: 'en montant net' };
const MEASURE_HEADERS = { nights: T.nights, stays: T.staysCount, net: T.netShort, basket: T.basket };
const CAPTIONS = {
  nights: 'Nuits vendues',
  stays: 'Séjours, comptés à leur arrivée,',
  net: 'Montant net, hors taxe de séjour',
  basket: 'Panier moyen (montant des séjours arrivés ÷ leur nombre), hors taxe de séjour,',
};

function YearView({ ranking, measure }) {
  const theme = useTheme();
  const isXs = useMediaQuery(theme.breakpoints.down('sm'));
  const { series, yearView } = ranking;
  if (measure === 'basket') return null;
  const data = yearView.map((col) => {
    const row = { label: col.current ? `${col.label} (${T.inProgress})` : col.label };
    series.forEach((s, i) => {
      const seg = col.segments[s.key][measure];
      row[`d${i}`] = Math.max(0, seg.done);
      row[`p${i}`] = Math.max(0, seg.pending);
    });
    return row;
  });
  const hasAhead = yearView.some((col) => series.some((s) => col.segments[s.key][measure].pending > 0));
  const subject = SUBJECTS[measure];
  return (
    <Box sx={{ mb: 1.5 }}>
      {hasAhead && <Legend items={[[hatchSwatch, T.alreadySold]]} />}
      <Box
        role="img"
        aria-label={`Cumul par plateforme de chaque exercice affiché, ${subject}. Les chiffres sont dans le classement ci-dessous.`}
        data-testid="platform-year-view"
      >
        <ResponsiveContainer width="100%" height={isXs ? 150 : 170}>
          <BarChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: 0 }} barCategoryGap="30%">
            <HatchDefs prefix="pm-year" channels={series} />
            <CartesianGrid vertical={false} stroke={c.grid} />
            <XAxis dataKey="label" height={24} tickLine={false} axisLine={{ stroke: theme.palette.divider }} tick={{ fontSize: 11, fill: c.tick }} />
            <YAxis width={44} tickLine={false} axisLine={false} tickCount={3} tick={{ fontSize: 11, fill: c.tick }} tickFormatter={(v) => formatAxis(measure, v)} />
            {series.flatMap((s, i) => [
              <Bar key={`d${s.key}`} dataKey={`d${i}`} stackId="year" fill={s.color} isAnimationActive={false} />,
              <Bar
                key={`p${s.key}`}
                dataKey={`p${i}`}
                stackId="year"
                fill={s.color}
                isAnimationActive={false}
                shape={(props) => <Rectangle {...props} fill={`url(#pm-year-${i})`} />}
              />,
            ])}
          </BarChart>
        </ResponsiveContainer>
      </Box>
    </Box>
  );
}

const ROW_COLUMNS = { xs: '24px minmax(0, 1fr) auto auto', sm: '24px minmax(0, 1.2fr) 110px minmax(0, 1.6fr) 110px' };
const ROW_COLUMNS_NO_SHARE = { xs: '24px minmax(0, 1fr) auto', sm: '24px minmax(0, 1.2fr) 130px' };

function Group({ group, measure }) {
  const rows = group.rows[measure];
  const sharing = measure !== 'basket';
  const columns = sharing ? ROW_COLUMNS : ROW_COLUMNS_NO_SHARE;
  const compared = rows.some((r) => r.shareChange != null);
  const vs = group.change
    ? (
      <>
        <YearOverYearBadge change={group.change[measure]} showEmpty />
        <Typography component="span" variant="caption" color="text.secondary">
          {' '}vs {shortExercise(group.previousLabel)}
        </Typography>
      </>
    )
    : <Typography component="span" variant="caption" color="text.secondary">{group.changeNote}</Typography>;
  return (
    <Box component="section" aria-label={longExercise(group.label)} data-testid={`ranking-group-${group.key}`} sx={{ mt: 2 }}>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: 1, mb: 0.5 }}>
        <Typography variant="subsectionHeader" component="h4">
          {longExercise(group.label)}{group.current ? ` · ${T.inProgress}` : ''}
        </Typography>
        <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1, flexWrap: 'wrap' }}>
          <Typography component="b" sx={{ fontVariantNumeric: 'tabular-nums' }}>{formatMeasure(measure, group.total[measure], { withUnit: true })}</Typography>
          <Box component="span">{vs}</Box>
        </Box>
      </Box>
      <Box
        aria-hidden="true"
        sx={{
          display: { xs: 'none', sm: 'grid' }, gridTemplateColumns: columns, gap: 1.5, py: 0.5,
          fontSize: 11, fontWeight: 600, letterSpacing: '.04em', textTransform: 'uppercase', color: 'text.secondary',
        }}
      >
        <span />
        <span>{T.platform}</span>
        <Box component="span" sx={{ textAlign: 'right' }}>{MEASURE_HEADERS[measure]}</Box>
        {sharing && <span>{T.share}</span>}
        {sharing && <Box component="span" sx={{ textAlign: 'right' }}>{compared ? `vs ${shortExercise(group.previousLabel)}` : ''}</Box>}
      </Box>
      <Box component="ol" sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {rows.map((r) => (
          <Box
            component="li"
            key={r.key}
            data-testid={`ranking-row-${group.key}-${r.key}`}
            sx={{
              display: 'grid',
              alignItems: 'center',
              gap: { xs: 0.5, sm: 1.5 },
              minHeight: 44,
              py: 0.5,
              borderTop: 1,
              borderColor: 'divider',
              gridTemplateColumns: columns,
              gridTemplateAreas: sharing ? { xs: '"rank name total change" ". share share share"', sm: 'none' } : { xs: '"rank name total"', sm: 'none' },
            }}
          >
            <Typography component="span" color="text.secondary" sx={{ gridArea: { xs: 'rank', sm: 'auto' } }}>{r.rank}</Typography>
            <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, minWidth: 0, gridArea: { xs: 'name', sm: 'auto' }, fontWeight: 600 }}>
              <Box component="span" aria-hidden="true" sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: r.color, flex: 'none' }} />
              <Box component="span" sx={{ overflowWrap: 'anywhere' }}>{r.label}</Box>
            </Box>
            <Typography component="span" sx={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', gridArea: { xs: 'total', sm: 'auto' } }}>
              {formatMeasure(measure, r[measure])}
            </Typography>
            {sharing && (
              <Box component="span" sx={{ display: 'flex', alignItems: 'center', gap: 1, gridArea: { xs: 'share', sm: 'auto' } }}>
                <Box aria-hidden="true" sx={{ flex: 1, height: 8, borderRadius: 99, bgcolor: 'action.hover', overflow: 'hidden' }}>
                  <Box sx={{ width: `${r.share ?? 0}%`, height: '100%', bgcolor: r.color }} />
                </Box>
                <Typography component="b" sx={{ minWidth: 40, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                  {r.share == null ? '—' : `${r.share} %`}
                </Typography>
              </Box>
            )}
            {sharing && (
              <Box component="span" sx={{ textAlign: 'right', gridArea: { xs: 'change', sm: 'auto' } }}>
                {r.shareChange == null ? null : <YearOverYearBadge change={r.shareChange} unit="points" showEmpty whole />}
              </Box>
            )}
          </Box>
        ))}
      </Box>
    </Box>
  );
}

export default function PlatformRanking({ ranking, measure, shown, onShown, loading = false }) {
  return (
    <Panel
      label={T.rankingPanel}
      action={<SegmentedSelect label={T.rankShownLabel} options={RANK_SHOWN} value={shown} onChange={onShown} />}
    >
      {loading ? <LoadingState variant="skeleton" rows={4} /> : (
        <>
          <YearView ranking={ranking} measure={measure} />
          {ranking.exercises.map((g) => <Group key={g.key} group={g} measure={measure} />)}
        </>
      )}
      <Typography variant="caption" component="p" color="text.secondary" sx={{ mt: 1.5, mb: 0 }}>
        {CAPTIONS[measure]} sur l'exercice entier{measure === 'basket' ? '' : ' ; parts arrondies pour faire 100 %, écart de part en points'}. Les écarts comparent les mois faits ou en cours.
        {ranking.exercises.some((g) => g.ahead) && ` ${T.currentCaption}`}
      </Typography>
    </Panel>
  );
}
