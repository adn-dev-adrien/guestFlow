/**
 * PlatformMonthlyChart — « Par mois » of « Canaux et séjours » (specs/accounting/platform-monthly-nights-and-revenue.md
 * rule 17; « Panier moyen » draws one line per channel instead of stacked bars, specs/accounting/finance-channels-and-stays.md rule 13): one stacked column per month of the exercise, one segment per platform in the server's order,
 * the months not yet over hatched, the previous exercise's monthly total as a dashed line on the months
 * the server compares. Axis and legend only — no figure on the marks and no tooltip (the table under it
 * carries every figure, rule 14); the `aria-label` points to it. Feature-local: it draws `months` as sent.
 *
 * Props:
 *   channels:  Array<{ key, label, color }>   in the ranking's order
 *   months:    Array<{ month, short, over, cells, total }>   server months (`cells[key][measure]`, `total.previous`)
 *   measure:   'nights' | 'stays' | 'net' | 'basket'
 *   label:     string                          accessible name (the chart's subject)
 *   previousLabel: string                      legend of the dashed line
 */
import React from 'react';
import { Box, useMediaQuery } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import {
  BarChart, Bar, Line, LineChart, XAxis, YAxis, ResponsiveContainer, CartesianGrid, Rectangle,
} from 'recharts';
import { chart as c } from '../utils/chartColors';
import { formatAxis } from '../utils/platformMonthlyFormat';
import { PLATFORM_MONTHLY_TEXT as T } from '../constants/platformMonthly';

export function HatchDefs({ prefix, channels }) {
  return (
    <defs>
      {channels.map((ch, i) => (
        <pattern key={ch.key} id={`${prefix}-${i}`} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="5" height="5" fill={ch.color} />
          <line x1="0" y1="0" x2="0" y2="5" stroke="#fff" strokeWidth="2.2" />
        </pattern>
      ))}
    </defs>
  );
}

export function Legend({ items }) {
  return (
    <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', fontSize: 12, color: 'text.secondary', my: 1 }}>
      {items.map(([swatch, label]) => (
        <Box key={label} component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>
          <Box component="span" aria-hidden="true" sx={{ width: 10, height: 10, borderRadius: '3px', ...swatch }} />{label}
        </Box>
      ))}
    </Box>
  );
}

export const hatchSwatch = { background: 'repeating-linear-gradient(45deg, #6E6A5E 0 2px, #fff 2px 4px)', border: '1px solid #6E6A5E' };

export default function PlatformMonthlyChart({ channels, months, measure, label, previousLabel }) {
  const theme = useTheme();
  const isXs = useMediaQuery(theme.breakpoints.down('sm'));
  // Recharts reads a dataKey as a path: the channel's key (« platform:booking.com ») would be split, so the series are indexed.
  const data = months.map((m) => {
    const before = m.total.previous ? m.total.previous[measure] : null;
    const row = { month: m.month, short: m.short, over: m.over, previousLine: before == null ? null : Math.max(0, before) };
    channels.forEach((ch, i) => {
      const value = m.cells[ch.key][measure];
      row[`s${i}`] = value == null ? null : Math.max(0, value);
    });
    return row;
  });
  const hasPrevious = data.some((r) => r.previousLine != null);
  const hasAhead = measure !== 'basket' && months.some((m) => !m.over);
  return (
    <Box>
      <Legend items={[
        ...channels.map((ch) => [{ bgcolor: ch.color }, ch.label]),
        ...(hasPrevious ? [[{ width: 14, height: 0, borderRadius: 0, borderTop: `1.5px dashed ${c.lastYearEdge}` }, previousLabel]] : []),
        ...(hasAhead ? [[hatchSwatch, T.alreadySold]] : []),
      ]}
      />
      <Box
        role="img"
        aria-label={label}
        data-testid="platform-monthly-chart"
        sx={{ '& .recharts-wrapper:focus, & .recharts-surface:focus': { outline: 'none' } }}
      >
        <ResponsiveContainer width="100%" height={isXs ? 200 : 240}>
          {measure === 'basket' ? (
            <LineChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke={c.grid} />
              <XAxis dataKey="short" interval={isXs ? 2 : 0} height={26} tickLine={false} axisLine={{ stroke: theme.palette.divider }} tick={{ fontSize: 11, fill: c.tick }} />
              <YAxis width={52} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: c.tick }} tickFormatter={(v) => formatAxis(measure, v)} />
              {channels.map((ch, i) => (
                <Line key={ch.key} type="linear" dataKey={`s${i}`} stroke={ch.color} strokeWidth={2} dot={{ r: 2.6, fill: ch.color }} activeDot={false} connectNulls={false} isAnimationActive={false} />
              ))}
              {hasPrevious && (
                <Line
                  type="linear" dataKey="previousLine" stroke={c.lastYearEdge} strokeWidth={1.5} strokeDasharray="4 3"
                  dot={{ r: 2.6, fill: '#fff', stroke: c.lastYearEdge, strokeWidth: 1.5 }} activeDot={false}
                  connectNulls={false} isAnimationActive={false}
                />
              )}
            </LineChart>
          ) : (
          <BarChart data={data} margin={{ top: 8, right: 4, bottom: 0, left: 0 }} barCategoryGap={isXs ? '12%' : '20%'}>
            <HatchDefs prefix="pm-hatch" channels={channels} />
            <CartesianGrid vertical={false} stroke={c.grid} />
            <XAxis
              dataKey="short"
              interval={isXs ? 2 : 0}
              height={26}
              tickLine={false}
              axisLine={{ stroke: theme.palette.divider }}
              tick={{ fontSize: 11, fill: c.tick }}
            />
            <YAxis width={44} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: c.tick }} tickFormatter={(v) => formatAxis(measure, v)} />
            {channels.map((ch, i) => (
              <Bar
                key={ch.key}
                dataKey={`s${i}`}
                stackId="month"
                fill={ch.color}
                isAnimationActive={false}
                shape={(props) => <Rectangle {...props} fill={props.payload.over ? ch.color : `url(#pm-hatch-${i})`} />}
              />
            ))}
            {hasPrevious && (
              <Line
                type="linear" dataKey="previousLine" stroke={c.lastYearEdge} strokeWidth={1.5} strokeDasharray="4 3"
                dot={{ r: 2.6, fill: '#fff', stroke: c.lastYearEdge, strokeWidth: 1.5 }} activeDot={false}
                connectNulls={false} isAnimationActive={false}
              />
            )}
          </BarChart>
          )}
        </ResponsiveContainer>
      </Box>
    </Box>
  );
}
