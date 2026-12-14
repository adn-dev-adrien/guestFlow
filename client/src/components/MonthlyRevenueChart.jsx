/**
 * MonthlyRevenueChart — « Revenu par mois » of the Suivi financier (specs/accounting/finance-dashboard-redesign.md
 * rules 22 and 44): each month of the exercise, this year's column stacked « payé ou passé » (rule 54's word)
 * (sapin) / « à venir » (miel profond), and last year drawn over the columns as a thin dashed line with a
 * hollow dot per month (specs/accounting/finance-ht-collection-and-last-year-line.md rules 1-5) — a month without a comparable
 * previous value is a gap in the line; the window's months highlighted when the window is not the whole exercise. Readable without
 * hover: the month's total (`totalLabel`, chosen and written by the server) sits above its column,
 * the current month is marked (bold sapin, underlined), months are abbreviated from `sm` up
 * (« janv. ») and initials on a phone. Colours are the theme's chart tokens (rule 45). Feature-local: it renders `dashboard.revenueMonths` as is.
 *
 * The caisse interne (specs/accounting/finance-internal-cash-and-plugin-activity.md rule 7) is stacked ON TOP of the month's bar as a hatched honey segment
 * (`chart.cash`), with its own legend entry: the revenue bar stays one plain bar, the caisse never inside it. The month's total, when written, stands above the
 * whole stack (`labelOn: 'cash'`).
 *
 * `mode="nights"` (specs/accounting/finance-revenue-by-stay-night.md rule 8, 10, 11) reads `dashboard.revenueMonthsByNight`: the legend says « Nuits passées » / « Nuits à venir »
 * and the tooltip « (dont … à venir) » as in cash mode; no caisse segment (the list carries none).
 *
 * Tooltip: one line per year — « Juillet 2026 : 11 938 € », then « Juillet 2025 : 12 257 € », and « Caisse interne : 85 € » when the month has some.
 *
 * Props:
 *   months:          dashboard.revenueMonths, or dashboard.revenueMonthsByNight in nights mode
 *   mode?:           'cash' (default) | 'nights'
 *   highlightWindow: boolean
 *   previousYear:    string   legend of last year's line (e.g. « 2025 »)
 *   formatAmount:    (n) => string
 */
import React from 'react';
import { Box, useMediaQuery } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { BarChart, Bar, Line, XAxis, Tooltip, ResponsiveContainer, ReferenceArea, CartesianGrid, LabelList } from 'recharts';
import { chart as c } from '../utils/chartColors';

const capitalise = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

export function MonthTooltip({ active, payload, formatAmount }) {
  if (!active || !payload?.length) return null;
  const m = payload[0].payload;
  return (
    <Box sx={{ bgcolor: c.tooltip, color: '#fff', px: 1.25, py: 0.75, borderRadius: '6px', fontSize: 12, lineHeight: 1.6, fontVariantNumeric: 'tabular-nums' }}>
      <Box><b>{capitalise(m.label)} : {formatAmount(m.revenue)}</b>{m.upcoming > 0 ? ` (dont ${formatAmount(m.upcoming)} à venir)` : ''}</Box>
      {m.internalCash ? <Box>Caisse interne : {formatAmount(m.internalCash)}</Box> : null}
      {m.previous != null && <Box>{capitalise(m.previousLabel)} : {formatAmount(m.previous)}</Box>}
    </Box>
  );
}

// The month under its column: abbreviation (or initial on a phone); the current month bold sapin,
// underlined, so the eye finds « now » without reading.
export function MonthTick({ x, y, payload, months, compact }) {
  const m = months.find((mo) => mo.month === payload.value) || months[payload.index];
  if (!m) return null;
  const text = compact ? m.initial : (m.short || m.initial);
  return (
    <g transform={`translate(${x},${y})`}>
      <text dy={12} textAnchor="middle" fontSize={11} fontWeight={m.isCurrent ? 700 : 400} fill={m.isCurrent ? c.current : c.tick}>{text}</text>
      {m.isCurrent && <rect x={-9} y={17} width={18} height={2} rx={1} fill={c.current} data-testid="current-month-mark" />}
    </g>
  );
}

// The total written above the whole stack. The server says which months carry one and on which
// segment (`totalLabel`, `labelOn`: the top of the stack); this only draws it.
export function TotalLabel({ x, y, width, value }) {
  if (!value) return null;
  return (
    <text x={x + width / 2} y={y - 5} textAnchor="middle" fontSize={11} fontWeight={600} fill={c.value} style={{ fontVariantNumeric: 'tabular-nums' }}>
      {value}
    </text>
  );
}

function Legend({ items }) {
  return (
    <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', fontSize: 12, color: 'text.secondary', my: 1 }}>
      {items.map(([swatch, label]) => (
        <Box key={label} component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>
          <Box component="span" sx={{ width: 10, height: 10, borderRadius: '3px', ...swatch }} />{label}
        </Box>
      ))}
    </Box>
  );
}

export default function MonthlyRevenueChart({ months, mode = 'cash', highlightWindow, previousYear, formatAmount }) {
  const theme = useTheme();
  const isXs = useMediaQuery(theme.breakpoints.down('sm'));
  const hasPrevious = months.some((m) => m.previous != null);
  // A refund attributed to an otherwise empty month would draw below the axis: the column stays at
  // 0 and the tooltip keeps the real amount.
  const data = months.map((m) => ({
    ...m,
    pastBar: Math.max(0, m.past),
    upcomingBar: Math.max(0, m.upcoming),
    previousLine: m.previous == null ? null : Math.max(0, m.previous),
    cashBar: Math.max(0, m.internalCash || 0),
    totalOnCash: m.labelOn === 'cash' ? m.totalLabel : '',
    totalOnPast: m.labelOn === 'past' ? m.totalLabel : '',
    totalOnUpcoming: m.labelOn === 'upcoming' ? m.totalLabel : '',
  }));
  const hasCash = months.some((m) => m.internalCash);
  const windowMonths = highlightWindow ? months.filter((m) => m.inWindow) : [];
  return (
    <Box>
      <Legend items={[
        [{ bgcolor: c.current }, mode === 'nights' ? 'Nuits passées' : 'Payé ou passé'],
        [{ bgcolor: c.upcoming }, mode === 'nights' ? 'Nuits à venir' : 'À venir'],
        ...(hasPrevious ? [[{ width: 14, height: 0, borderRadius: 0, borderTop: `1.5px dashed ${c.lastYearEdge}` }, previousYear]] : []),
        ...(hasCash ? [[{ background: `repeating-linear-gradient(45deg, ${c.cash.stroke} 0 2px, ${c.cash.fill} 2px 5px)`, border: `1px solid ${c.cash.stroke}` }, 'Caisse interne (hors compta)']] : []),
      ]} />
      <Box
        sx={{
          '& .recharts-wrapper:focus, & .recharts-surface:focus': { outline: 'none' },
          '& .recharts-wrapper:focus-visible, & .recharts-surface:focus-visible': { outline: `2px solid ${c.current}`, outlineOffset: 2, borderRadius: '4px' },
        }}
      >
        <ResponsiveContainer width="100%" height={isXs ? 200 : 240}>
          <BarChart data={data} margin={{ top: 20, right: 4, bottom: 0, left: 4 }} barGap={2} barCategoryGap={isXs ? '12%' : '20%'}>
            {hasCash && (
              <defs>
                <pattern id="cash-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                  <rect width="6" height="6" fill={c.cash.fill} />
                  <line x1="0" y1="0" x2="0" y2="6" stroke={c.cash.stroke} strokeWidth="2.2" />
                </pattern>
              </defs>
            )}
            <CartesianGrid vertical={false} stroke={c.grid} />
            {windowMonths.length > 0 && <ReferenceArea x1={windowMonths[0].month} x2={windowMonths[windowMonths.length - 1].month} fill={c.band} fillOpacity={1} ifOverflow="extendDomain" />}
            <XAxis dataKey="month" interval={0} height={26} tickLine={false} axisLine={{ stroke: theme.palette.divider }} tick={<MonthTick months={months} compact={isXs} />} />
            <Tooltip content={<MonthTooltip formatAmount={formatAmount} />} cursor={{ fill: c.cursor }} />
            <Bar dataKey="pastBar" stackId="current" fill={c.current} isAnimationActive={false}>
              <LabelList dataKey="totalOnPast" content={<TotalLabel />} />
            </Bar>
            <Bar dataKey="upcomingBar" stackId="current" fill={c.upcoming} stroke="#fff" strokeWidth={1} radius={hasCash ? 0 : [4, 4, 0, 0]} isAnimationActive={false}>
              <LabelList dataKey="totalOnUpcoming" content={<TotalLabel />} />
            </Bar>
            {hasCash && (
              <Bar dataKey="cashBar" stackId="current" fill="url(#cash-hatch)" stroke={c.cash.stroke} strokeWidth={1} radius={[4, 4, 0, 0]} isAnimationActive={false}>
                <LabelList dataKey="totalOnCash" content={<TotalLabel />} />
              </Bar>
            )}
            {hasPrevious && (
              <Line
                type="linear" dataKey="previousLine" stroke={c.lastYearEdge} strokeWidth={1.5} strokeDasharray="4 3"
                dot={{ r: 2.6, fill: '#fff', stroke: c.lastYearEdge, strokeWidth: 1.5 }} activeDot={false}
                connectNulls={false} isAnimationActive={false}
              />
            )}
          </BarChart>
        </ResponsiveContainer>
      </Box>
      {!hasPrevious && <Box sx={{ fontSize: 12, color: 'text.secondary', mt: 0.5 }}>Pas encore d'an dernier à comparer.</Box>}
    </Box>
  );
}
