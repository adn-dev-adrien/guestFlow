/**
 * FinanceHero — the light card at the top of the Suivi financier (specs/accounting/finance-dashboard-redesign.md
 * §3.2): the window's revenue, its comparison with last year, the goal bar, six figures no tile
 * repeats and the cumulative curve, graduated on the calendar by `hero.axis`. Until the first month of
 * the exercise is over (`hero.curveCompact`, rule 46) the curve stays, 56 px high instead of 120: no
 * summary line replaces it. Feature-local: it renders `dashboard.hero` as is.
 *
 * Props:
 *   hero:          dashboard.hero
 *   showHt:        dashboard.showHt — false when no stay of the view is under VAT (the HT figure is dropped)
 *   windowLabel:   string   « Exercice 2026 », « septembre 2026 »…
 *   asOf:          'YYYY-MM-DD' | null   « au <date> » while the window is running
 *   propertyName?: string
 *   fiscalYearLabel: string
 *   format:        { amount, perNight?, percent, date } presentational formatters (`perNight`: the per-night
 *                  amounts, to the cent under 100 €, specs/accounting/finance-revpar-year-over-year.md rule 24)
 *   comparisons?:  { nights, occupancy, revenuePerNight, revPar } — each the year-over-year pill props
 *                  (`utils/comparisonPill`), drawn under its figure (specs/accounting/finance-revpar-year-over-year.md rule 16)
 *   definitions?:  { nights, occupancy, revenuePerNight, revPar, openNights } — the « i » of each figure
 *   showCurve?:    boolean  default true; false where the page draws the same money elsewhere (rule 9, 2027-01-02)
 *
 * Under the figure, the HT collection band (specs/accounting/finance-ht-collection-and-last-year-line.md rules 6-11, 13) draws `hero.htCollection`
 * as the server wrote it: a two-segment bar (encaissé sapin, reste miel) and « CA HT », « encaissé HT », « reste à encaisser HT ».
 * It follows the window (named once, by the card's title); when `showHt` is false the labels drop « HT » (rule 10,
 * specs/accounting/vat-optional-mode.md rule 12 d). It covers the same scope as the big figure (rule 13: the whole domain, a plugin card, or a logement), so a plugin card draws it too; absent only without `htCollection`.
 *
 * The caisse interne (specs/accounting/finance-internal-cash-and-plugin-activity.md rule 6) is written under the CA, apart (« + 1 860 € en caisse interne, hors compta »),
 * and hidden at 0 €. With a plugin card selected (`hero.activity`, rule 12) the six night figures give way to the card's own measure — « séances · heures »,
 * « occupation · prix moyen » — and its notes, all written by the server.
 */
import React from 'react';
import { Box, LinearProgress, Typography, useMediaQuery } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { AreaChart, Area, CartesianGrid, Line, ReferenceLine, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import YearOverYearBadge from './YearOverYearBadge';
import DefinitionButton from './DefinitionButton';
import { chart } from '../utils/chartColors';
import useElementWidth from '../hooks/useElementWidth';
import { everyNth, xInterval } from '../utils/reportChart';

function BandFigure({ amount, caption, dot }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Box sx={{ fontWeight: 700, fontSize: { xs: 14, sm: 16 }, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{amount}</Box>
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 0.6, fontSize: 12, color: 'text.secondary', lineHeight: 1.35, mt: 0.25 }}>
        {dot && <Box component="span" aria-hidden sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: dot, flexShrink: 0, mt: '5px' }} />}
        <span>{caption}</span>
      </Box>
    </Box>
  );
}

function HtCollectionBand({ htCollection, showHt, format }) {
  const { total, collected, remaining, ratio } = htCollection;
  const ht = showHt ? ' HT' : '';
  const share = ratio == null ? 0 : Math.min(1, Math.max(0, ratio));
  return (
    <Box data-testid="ht-collection-band" sx={{ mt: 1.75, maxWidth: 560 }}>
      <Box
        role="img"
        aria-label={`${format.percent(share)} encaissé`}
        sx={{ display: 'flex', height: 10, borderRadius: 99, overflow: 'hidden', bgcolor: 'neutral.soft' }}
      >
        <Box data-testid="ht-collection-collected" sx={{ width: `${share * 100}%`, bgcolor: 'primary.main' }} />
        {total > 0 && remaining > 0 && <Box data-testid="ht-collection-remaining" sx={{ width: `${(1 - share) * 100}%`, bgcolor: chart.upcoming }} />}
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: { xs: 1, sm: 2 }, mt: 1 }}>
        <BandFigure amount={format.amount(total)} caption={`CA${ht}`} />
        <BandFigure amount={format.amount(collected)} caption={`encaissé${ht}`} dot="primary.main" />
        <BandFigure amount={format.amount(remaining)} caption={`reste à encaisser${ht}`} dot={chart.upcoming} />
      </Box>
    </Box>
  );
}

export function CurveTooltip({ active, payload, format }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <Box sx={{ bgcolor: chart.tooltip, color: '#fff', px: 1.25, py: 0.75, borderRadius: '6px', fontSize: 12, lineHeight: 1.5, fontVariantNumeric: 'tabular-nums' }}>
      <Box sx={{ fontWeight: 700 }}>au {format.date(p.day)}</Box>
      {p.current == null && p.upcoming != null
        ? <Box>{format.amount(p.upcoming)} cette année (dont {format.amount(p.toCome)} à venir)</Box>
        : <Box>{p.current == null ? '—' : format.amount(p.current)} cette année</Box>}
      {p.previous != null && <Box>{format.amount(p.previous)} l'an dernier</Box>}
    </Box>
  );
}

// Rule 5 of specs/accounting/finance-last-year-whole-exercise.md — this year's « à venir » part goes on after
// today, dashed. `upcomingLine` joins it to the solid curve at today's point (the server always sends one on
// `asOf`); the share still to come is the point's own `toCome`.
export function withUpcoming(cumulative) {
  const today = [...cumulative].reverse().find((p) => p.current != null);
  return cumulative.map((p) => {
    if (p.upcoming != null) return { ...p, upcomingLine: p.upcoming };
    return p === today ? { ...p, upcomingLine: p.current } : p;
  });
}

// The light card (specs/accounting/finance-dashboard-redesign.md rule 52, Adrien 2026-11-05, supersedes the ink
// banner of rule 31): white, a fir rule on top, the page's own text colours and chart tokens.
const CURVE_HEIGHT = 120;
const CURVE_HEIGHT_COMPACT = 56;

// `note` (specs/accounting/finance-revpar-year-over-year.md rule 20) — a word after the label: the open nights name
// the occupied ones, so that the rate reads as their ratio.
function Figure({ value, label, note, info, pill }) {
  return (
    <Box sx={{ position: 'relative', bgcolor: 'background.paper', px: { xs: 1.5, sm: 2 }, py: 1.5, display: 'flex', flexDirection: 'column', justifyContent: 'center', minHeight: 72, minWidth: 0 }}>
      {info && <Box sx={{ position: 'absolute', top: 8, right: 8 }}><DefinitionButton label={label} definition={info} /></Box>}
      <Typography sx={{ fontWeight: 700, fontSize: '1.3rem', fontVariantNumeric: 'tabular-nums', lineHeight: 1.2, pr: info ? 3 : 0 }}>{value}</Typography>
      <Typography variant="caption" sx={{ color: 'text.secondary', mt: 0.25 }}>{label}{note ? ` · ${note}` : ''}</Typography>
      {pill && (
        // Rule 52 — one line from sm up: the pill never splits its « (N-1 : …) » there; on a phone it may wrap.
        <Box sx={{ mt: 0.5, '& > span': { flexWrap: { xs: 'wrap', sm: 'nowrap' }, whiteSpace: { sm: 'nowrap' } } }}>
          <YearOverYearBadge change={pill.change} previous={pill.previous} unit={pill.unit} showEmpty />
        </Box>
      )}
    </Box>
  );
}

const signed = (amount, format) => `${amount < 0 ? '−' : '+'} ${format.amount(Math.abs(amount))}`;

// The measure of a plugin card as figures: the server names the units, the volume, the occupancy and the price per unit.
function activityFigures(activity, format) {
  const out = [];
  if (activity.units) {
    out.push({
      value: [activity.units.value.toLocaleString('fr-FR'), activity.volume ? `${activity.volume.value.toLocaleString('fr-FR')} ${activity.volume.unit}` : null].filter(Boolean).join(' · '),
      label: [activity.units.label, activity.volume ? activity.volume.label : null].filter(Boolean).join(' · '),
    });
  }
  if (activity.occupancy || activity.pricePerUnit) {
    out.push({
      value: [activity.occupancy ? format.percent(activity.occupancy.rate) : null, activity.pricePerUnit ? `${format.amount(activity.pricePerUnit.amount)}/${activity.pricePerUnit.unit}` : null].filter(Boolean).join(' · '),
      label: [activity.occupancy ? 'occupation' : null, activity.pricePerUnit ? 'prix moyen' : null].filter(Boolean).join(' · '),
    });
  }
  return out;
}

export default function FinanceHero({ hero, showHt = true, windowLabel, asOf, propertyName, fiscalYearLabel, format, comparisons = {}, definitions = {}, showCurve = true }) {
  const hasPrevious = hero.cumulative.some((p) => p.previous != null);
  const hasUpcoming = hero.cumulative.some((p) => p.upcoming != null);
  const points = withUpcoming(hero.cumulative);
  const todayX = hasUpcoming ? [...hero.cumulative].reverse().find((p) => p.current != null)?.x : null;
  const dash = '—';
  const perNight = format.perNight || format.amount;
  const labels = new Map(hero.axis.map((t) => [t.x, t.label]));
  // specs/design-system/report-grammar.md rule 40 — the month ticks are evenly spaced at every width: every Nth from
  // the first, N from the curve's measured width (never Recharts' collision pass, which drops months
  // unevenly).
  const theme = useTheme();
  const narrow = useMediaQuery(theme.breakpoints.down('sm'));
  const [curveRef, curveWidth] = useElementWidth();
  const axisInterval = xInterval(hero.axis.map((t) => ({ key: t.x, label: t.label })), narrow, curveWidth ? curveWidth - 8 : null, { thin: false });
  const axisTicks = typeof axisInterval === 'number' ? everyNth(hero.axis.map((t) => t.x), axisInterval) : hero.axis.map((t) => t.x);
  return (
    <Box
      component="section"
      aria-label="Chiffre d'affaires"
      sx={{
        borderRadius: 1, color: 'text.primary', bgcolor: 'background.paper', mb: 2,
        border: 1, borderColor: 'divider', boxShadow: (t) => `inset 0 3px 0 ${t.palette.primary.main}`,
        px: { xs: 2, sm: 3 }, pt: { xs: 2.25, sm: 2.75 }, pb: 1.5,
      }}
    >
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 1fr) minmax(0, 1.2fr)' }, gap: 3, alignItems: 'center' }}>
        <Box>
          <Typography variant="sectionHeader" component="p" sx={{ color: 'primary.main' }}>
            Chiffre d'affaires · {windowLabel}{asOf ? ` · au ${format.date(asOf)}` : ''}{propertyName ? ` · ${propertyName}` : ''}
          </Typography>
          <Typography component="p" sx={{ fontWeight: 700, fontSize: { xs: '2.25rem', sm: '3rem' }, lineHeight: 1.05, letterSpacing: '-0.02em', my: 1, fontVariantNumeric: 'tabular-nums' }}>
            {format.amount(hero.revenue)}
          </Typography>
          <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>
            {/* specs/accounting/finance-dashboard-redesign.md rule 58 (D-HC20) — the span is said once, by the notice under the card. */}
            {hero.yoy && <YearOverYearBadge change={hero.yoy.change} />}
            <Box component="span" sx={{ color: 'text.secondary' }}>
              {/* specs/accounting/finance-ht-collection-and-last-year-line.md rule 13 — the band says the HT figure; never twice. */}
              {hero.activity
                ? (showHt && !hero.htCollection ? `${format.amount(hero.revenueHt)} HT` : '')
                : `net de commissions · ${hero.stays} séjour${hero.stays > 1 ? 's' : ''}`}
            </Box>
          </Box>
          {Boolean(hero.internalCash) && (
            <Typography data-testid="hero-internal-cash" component="p" sx={{ mt: 0.5, fontSize: 14, color: 'text.secondary' }}>
              <Box component="b" sx={{ color: 'text.primary', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{signed(hero.internalCash, format)}</Box> en caisse interne, hors compta
            </Typography>
          )}
          {hero.activity && hero.activity.notes.map((note) => (
            <Typography key={note} variant="caption" component="p" sx={{ color: 'text.secondary', mt: 0.25 }}>{note}</Typography>
          ))}
          {hero.htCollection && <HtCollectionBand htCollection={hero.htCollection} showHt={showHt} format={format} />}
          {hero.goal && (
            <Box sx={{ mt: 1.75, maxWidth: 520 }}>
              <LinearProgress
                variant="determinate"
                value={Math.min(100, hero.goal.ratio * 100)}
                aria-label="Progression vers l'objectif"
                sx={{ height: 10, borderRadius: 99, bgcolor: 'neutral.soft', '& .MuiLinearProgress-bar': { borderRadius: 99, bgcolor: 'primary.main' } }}
              />
              <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, flexWrap: 'wrap', fontSize: 12.5, color: 'text.secondary', mt: 0.75 }}>
                <span><b>{format.percent(hero.goal.ratio)}</b> de l'objectif · reste {format.amount(hero.goal.remaining)}</span>
                <span>objectif {fiscalYearLabel} : {format.amount(hero.goal.amount)}</span>
              </Box>
            </Box>
          )}
        </Box>
        <Box
          // Hairlines between the cells are the divider showing through a 1 px gap, so they never double up.
          sx={{
            display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '1px', borderRadius: '12px', overflow: 'hidden',
            bgcolor: 'divider', border: 1, borderColor: 'divider',
          }}
        >
          {hero.activity ? activityFigures(hero.activity, format).map((figure) => <Figure key={figure.label} value={figure.value} label={figure.label} />) : (
            <>
              <Figure value={hero.nights.toLocaleString('fr-FR')} label="nuits vendues" info={definitions.nights} pill={comparisons.nights} />
              <Figure value={hero.occupancy == null ? dash : format.percent(hero.occupancy)} label="taux d'occupation" info={definitions.occupancy} pill={comparisons.occupancy} />
              <Figure value={hero.revenuePerNight == null ? dash : perNight(hero.revenuePerNight)} label="revenu moyen / nuit" info={definitions.revenuePerNight} pill={comparisons.revenuePerNight} />
              {'revPar' in hero && <Figure value={hero.revPar == null ? dash : perNight(hero.revPar)} label="RevPAR · par nuit ouverte" info={definitions.revPar} pill={comparisons.revPar} />}
              <Figure value={hero.directShare == null ? dash : format.percent(hero.directShare)} label="en direct" />
              {'openNights' in hero && <Figure value={hero.openNights.toLocaleString('fr-FR')} label="nuits ouvertes" note={`dont ${hero.occupiedNights.toLocaleString('fr-FR')} occupées`} info={definitions.openNights} />}
            </>
          )}
        </Box>
      </Box>
      {showCurve && (
        <Box ref={curveRef} sx={{ mt: 2, pt: 0.75, borderTop: 1, borderColor: 'divider' }}>
          <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', fontSize: 12, color: 'text.secondary', my: 0.75 }}>
            <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}><Box component="span" sx={{ width: 10, height: 10, borderRadius: '3px', bgcolor: chart.current }} />Cumulé</Box>
            {hasPrevious
              && <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}><Box component="span" sx={{ width: 16, borderTop: `2.5px dashed ${chart.lastYearEdge}` }} />Même période, an dernier</Box>}
            {hasUpcoming
              && <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}><Box component="span" sx={{ width: 16, borderTop: `2.5px dashed ${chart.upcoming}` }} />À venir</Box>}
          </Box>
          <ResponsiveContainer width="100%" height={hero.curveCompact ? CURVE_HEIGHT_COMPACT : CURVE_HEIGHT}>
            <AreaChart data={points} margin={{ top: 6, right: 4, bottom: 0, left: 4 }}>
              <defs>
                <linearGradient id="heroFill" x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0" stopColor={chart.current} stopOpacity={0.18} />
                  <stop offset="1" stopColor={chart.current} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid horizontal={false} stroke={chart.grid} />
              <XAxis
                type="number" dataKey="x" domain={['dataMin', 'dataMax']}
                ticks={axisTicks} tickFormatter={(x) => labels.get(x)} interval={typeof axisInterval === 'number' ? 0 : axisInterval}
                tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: chart.tick, textAnchor: 'start' }}
              />
              <YAxis hide domain={[0, 'auto']} />
              <Tooltip content={<CurveTooltip format={format} />} cursor={{ stroke: chart.lastYearEdge }} />
              {todayX != null && (
                <ReferenceLine
                  x={todayX} stroke={chart.today} strokeWidth={1}
                  label={narrow ? undefined : { value: "aujourd'hui", position: 'insideTopRight', fontSize: 11, fill: chart.today }}
                />
              )}
              {hasUpcoming && <Line dataKey="upcomingLine" stroke={chart.upcoming} strokeWidth={2.6} strokeDasharray="6 4" dot={false} connectNulls={false} isAnimationActive={false} />}
              {hasPrevious && <Line dataKey="previous" stroke={chart.lastYearEdge} strokeWidth={2} strokeDasharray="6 4" dot={false} isAnimationActive={false} />}
              <Area dataKey="current" stroke={chart.current} strokeWidth={2.6} fill="url(#heroFill)" connectNulls={false} dot={false} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        </Box>
      )}
    </Box>
  );
}
