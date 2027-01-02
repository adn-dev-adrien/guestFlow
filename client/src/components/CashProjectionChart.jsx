/**
 * CashProjectionChart — « Trésorerie de l'exercice » of the Suivi financier
 * (specs/planning/mobile-dashboard-exercise-cash.md rule 18): the cumulative money of an exercise as one line —
 * solid (sapin) for what was received up to today, dashed (miel) for what is still expected — with a
 * date cursor answering « D'ici le … : N € encaissés, dont M € encore attendus », and last year's money
 * received as a thin grey dashed line with its own sentence under the answer (rules 21-22).
 *
 * Feature-agnostic: it only draws the series it is given. Every figure, label and ordering comes from the
 * server (`dashboard.cashProjection`); the component maps them to pixels (axis scale, cursor position) and
 * never adds up money. The cursor answers from the last daily point not after it.
 *
 * Props:
 *   projection:    dashboard.cashProjection (months, daily, today, from, to, end, xMax, todayX, empty…)
 *   formatAmount:  (n) => string   the page's currency format
 *   previousYear:  string          legend of last year's line (e.g. « 2025 »)
 *
 * Cursor: drag or tap the curve, or type a date. The answer sits above the chart, never
 * under the finger. A visually hidden table repeats the months for assistive technology.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Box, Typography } from '@mui/material';
import useElementWidth from '../hooks/useElementWidth';
import { chart as c } from '../utils/chartColors';
import { visuallyHidden } from '../utils/visuallyHidden';
import DateField from './DateField';
import YearOverYearBadge from './YearOverYearBadge';

const PAD_R = 10;
const FALLBACK_WIDTH = 640;

// A rounded-up axis maximum with four even steps (the tightest of these steps × 10ⁿ that holds the value): pixel layout only.
function niceMax(v) {
  if (!(v > 0)) return 1;
  const pow = 10 ** Math.floor(Math.log10(v));
  const step = [0.25, 0.3, 0.4, 0.5, 0.6, 0.8, 1, 1.5, 2, 2.5].find((k) => k * pow * 4 >= v);
  return step * pow * 4;
}
const kilo = (v) => (v >= 1000 ? `${(Math.round(v / 100) / 10).toLocaleString('fr-FR')} k€` : `${Math.round(v)} €`);
const longDate = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

export default function CashProjectionChart({ projection, formatAmount, previousYear }) {
  const [boxRef, measured] = useElementWidth();
  const [cursor, setCursor] = useState(null);
  const gesture = useRef(null);

  useEffect(() => { setCursor(null); }, [projection.from, projection.to]);

  if (projection.empty) {
    return <Typography variant="body2" color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>Aucun séjour sur cet exercice.</Typography>;
  }

  const phone = (measured || FALLBACK_WIDTH) < 520;
  const W = measured || FALLBACK_WIDTH;
  const padL = phone ? 40 : 48;
  const plotW = Math.max(40, W - padL - PAD_R);
  const xOf = (offset) => padL + (offset / projection.xMax) * plotW;
  const { daily, months } = projection;

  const cursorDate = cursor || projection.end;
  const selected = [...daily].reverse().find((d) => d.date <= cursorDate) || daily[0];

  // Chart geometry.
  const H = phone ? 220 : 240;
  const top = 16;
  const bottom = 22;
  const h = H - top - bottom;
  const lastYear = daily.filter((d) => d.previous != null);
  const maxV = niceMax(Math.max(...daily.map((d) => Math.max(d.cumulative, d.previous ?? 0))) * 1.04);
  const y = (v) => top + h - (v / maxV) * h;
  // Money only moves on payment days: the lines are steps (across, then up), never a diagonal between two dates.
  const steps = (points, startY, yOf) => points.map((p, i) => (i === 0
    ? `M${xOf(p.x).toFixed(1)},${y(startY(p)).toFixed(1)}${startY(p) === yOf(p) ? '' : ` V${y(yOf(p)).toFixed(1)}`}`
    : `H${xOf(p.x).toFixed(1)} V${y(yOf(p)).toFixed(1)}`)).join(' ');
  const solid = daily.filter((d) => d.solid != null);
  const dashed = daily.filter((d) => d.dashed != null);
  // The dashed line leaves the solid one where it stops, then steps up by what is late or due now.
  const solidPath = steps(solid, (p) => p.solid, (p) => p.solid);
  const dashedPath = steps(dashed, (p) => p.receivedCumulative, (p) => p.dashed);
  const lastYearEnd = lastYear[lastYear.length - 1];
  const showToday = projection.todayMonth != null;
  const todayRight = projection.todayX > projection.xMax / 2;
  // The year's name sits above its line, under it where this year's line or « Aujourd'hui » would cross it.
  const lift = lastYearEnd ? y(lastYearEnd.previous) - y(lastYearEnd.cumulative) : 0;
  const nameUnder = lastYearEnd && ((lift > 0 && lift < 16) || (showToday && todayRight && y(lastYearEnd.previous) < top + 26));
  const area = (path, points) => `${path} L${xOf(points[points.length - 1].x).toFixed(1)},${y(0)} L${xOf(points[0].x).toFixed(1)},${y(0)} Z`;

  const widthOf = (i) => (i + 1 < months.length ? months[i + 1].x : projection.xMax) - months[i].x;

  const moveTo = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const offset = ((event.clientX - rect.left - padL) / plotW) * projection.xMax;
    const point = [...daily].reverse().find((d) => d.x <= offset) || daily[0];
    setCursor(point.date);
  };
  // A mouse moves the cursor at once. A finger only does on a tap, or once the move is clearly horizontal: a vertical
  // scroll that starts on the chart must never move it.
  const SLOP = 10;
  const onDown = (e) => {
    gesture.current = { x: e.clientX, y: e.clientY, drag: e.pointerType === 'mouse' };
    if (gesture.current.drag) { e.currentTarget.setPointerCapture?.(e.pointerId); moveTo(e); }
  };
  const onMove = (e) => {
    const g = gesture.current;
    if (!g) return;
    if (!g.drag && Math.abs(e.clientX - g.x) > SLOP && Math.abs(e.clientX - g.x) > Math.abs(e.clientY - g.y)) {
      g.drag = true;
      e.currentTarget.setPointerCapture?.(e.pointerId);
    }
    if (g.drag) moveTo(e);
  };
  const onUp = (e) => {
    const g = gesture.current;
    gesture.current = null;
    if (g && !g.drag && Math.abs(e.clientX - g.x) <= SLOP && Math.abs(e.clientY - g.y) <= SLOP) moveTo(e);
  };

  // A phone names every other month, starting from the window's first so the one picked is always named.
  const tickEvery = phone ? 2 : 1;
  const tickFrom = Math.max(0, months.findIndex((m) => m.inWindow)) % tickEvery;

  return (
    <Box ref={boxRef} sx={{ position: 'relative', minWidth: 0 }}>
      <Box
        aria-live="polite"
        data-testid="cash-answer"
        sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 0.75, columnGap: 1.25, mb: 1 }}
      >
        <Typography variant="body2" color="text.secondary">
          {cursorDate === projection.end ? <b>{projection.endCaption}</b> : <>D'ici le <b>{longDate(cursorDate)}</b></>}
        </Typography>{' '}
        <Typography component="span" sx={{ fontSize: '1.35rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{formatAmount(selected.cumulative)}</Typography>{' '}
        <Typography variant="body2" color="text.secondary">
          encaissés{selected.expectedCumulative > 0 ? <>, dont <b>{formatAmount(selected.expectedCumulative)}</b> encore attendus</> : null}
        </Typography>
        <DateField
          size="small"
          label="Date"
          value={cursorDate}
          onChange={(e) => e.target.value && setCursor(e.target.value)}
          slotProps={{ htmlInput: { min: projection.from, max: projection.end } }}
          sx={{ ml: { sm: 'auto' }, minWidth: 150 }}
        />
        {selected.previous != null && (
          <Typography variant="body2" color="text.secondary" sx={{ flexBasis: '100%', fontVariantNumeric: 'tabular-nums', '& b': { whiteSpace: 'nowrap' } }}>
            {cursorDate === projection.end ? "L'an dernier, au final" : "L'an dernier à la même date"}{projection.previousSince ? ` (depuis ${projection.previousSince})` : ''} : <b>{formatAmount(selected.previous)}</b>{' '}
            {selected.previousChange != null && <YearOverYearBadge change={selected.previousChange} showEmpty />}
            {selected.previousChange != null && selected.compared != null && <> <b>{formatAmount(selected.compared)}</b> cette année sur les mêmes mois</>}
          </Typography>
        )}
      </Box>

      <svg width={W} height={H} role="img" aria-label="Trésorerie cumulée de l'exercice" style={{ display: 'block', touchAction: 'pan-y' }}>
        {[0, 1, 2, 3, 4].map((i) => (
          <g key={i}>
            <line x1={padL} x2={W - PAD_R} y1={y((maxV * i) / 4)} y2={y((maxV * i) / 4)} stroke={c.grid} />
            <text x={padL - 6} y={y((maxV * i) / 4) + 4} textAnchor="end" fontSize={10.5} fill={c.tick}>{kilo((maxV * i) / 4)}</text>
          </g>
        ))}
        {months.map((m, i) => (i % tickEvery === tickFrom ? (
          <text key={m.key} x={xOf(m.x + widthOf(i) / 2)} y={H - 6} textAnchor="middle" fontSize={10.5} fill={c.tick} opacity={m.inWindow ? 1 : 0.45}>{m.label}</text>
        ) : null))}
        {months.some((m) => m.key === 'after') && (
          <rect x={xOf(months[months.length - 1].x)} y={top} width={xOf(projection.xMax) - xOf(months[months.length - 1].x)} height={h} fill={c.band} />
        )}
        {solid.length > 1 && <path d={area(solidPath, solid)} fill="rgba(47,93,70,.08)" />}
        {dashed.length > 1 && <path d={area(dashedPath, dashed)} fill="rgba(176,127,46,.08)" />}
        {lastYearEnd && (
          <g data-testid="cash-last-year">
            <path d={steps(lastYear, (p) => p.previous, (p) => p.previous)} fill="none" stroke={c.lastYearEdge} strokeWidth={1.5} strokeDasharray="4 3" strokeLinejoin="round" />
            <text x={xOf(lastYearEnd.x) - 7} y={y(lastYearEnd.previous) + (nameUnder ? 13 : -4)} textAnchor="end" fontSize={10.5} fill={c.tick}>{previousYear}</text>
          </g>
        )}
        {dashed.length > 0 && <path d={dashedPath} fill="none" stroke={c.upcoming} strokeWidth={2} strokeDasharray="5 4" strokeLinejoin="round" />}
        {solid.length > 1 && <path d={solidPath} fill="none" stroke={c.current} strokeWidth={2.2} strokeLinejoin="round" />}
        {showToday && (
          <g data-testid="cash-today">
            <line x1={xOf(projection.todayX)} x2={xOf(projection.todayX)} y1={top} y2={y(0)} stroke={c.today} strokeDasharray="2 3" />
            <text x={xOf(projection.todayX) + (todayRight ? -4 : 4)} y={top + 9} textAnchor={todayRight ? 'end' : 'start'} fontSize={10.5} fill="#6F5112">Aujourd'hui</text>
          </g>
        )}
        <line x1={xOf(selected.x)} x2={xOf(selected.x)} y1={top} y2={y(0)} stroke={c.value} data-testid="cash-cursor" />
        {selected.previous != null && <circle cx={xOf(selected.x)} cy={y(selected.previous)} r={4} fill="#fff" stroke={c.lastYearEdge} strokeWidth={1.5} />}
        <circle cx={xOf(selected.x)} cy={y(selected.cumulative)} r={5.5} fill="#fff" stroke={c.value} strokeWidth={2} />
        <rect
          x={padL} y={0} width={plotW} height={H} fill="transparent" style={{ cursor: 'ew-resize' }} data-testid="cash-hit"
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={() => { gesture.current = null; }}
        />
      </svg>

      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2, fontSize: 12, color: 'text.secondary', mt: 1 }}>
        <Legend line={{ borderTop: `3px solid ${c.current}` }}>Encaissé cumulé</Legend>
        <Legend line={{ borderTop: `3px dashed ${c.upcoming}` }}>Projection (encaissé + attendu)</Legend>
        {lastYearEnd && <Legend line={{ borderTop: `1.5px dashed ${c.lastYearEdge}` }}>{previousYear}, encaissé cumulé</Legend>}
      </Box>

      <table style={visuallyHidden}>
        <caption>Trésorerie par mois</caption>
        <thead><tr><th>Mois</th><th>Reçu</th><th>Attendu</th>{lastYearEnd && <th>Un an plus tôt</th>}</tr></thead>
        <tbody>
          {months.map((m) => (
            <tr key={m.key}>
              <td>{m.title}</td><td>{formatAmount(m.received)}</td><td>{formatAmount(m.expected)}</td>
              {lastYearEnd && <td>{m.previous == null ? '—' : formatAmount(m.previous)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </Box>
  );
}

function Legend({ children, line }) {
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>
      <Box component="span" sx={{ width: 18, ...line }} />
      {children}
    </Box>
  );
}
