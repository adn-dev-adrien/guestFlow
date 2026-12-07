/**
 * PaceCurveChart — the cumulative booking curve of « Réservations à venir, à date »
 * (specs/pricing/booking-pace-readability.md rules 4-5): the value on the books by booking date, this year in
 * solid fir up to today, last year (each date shifted one year) dashed, a band on the stay dates, the
 * « aujourd'hui » marker with both values and the gap between them, and last year's final as an open circle.
 * Every point, the gap's label and tone and the final's label come from the server; last year's line is
 * only drawn where the server sends values (never before it is comparable). Feature-local: it renders
 * `/finance/pace` (or `/pace/:month`) `curve` as is.
 *
 * Hover or tap reads the date, this year's value (up to today) and last year's at the same date.
 *
 * Props:
 *   curve:       { from, to, today, stayFrom, points: [{ date, current, lastYear }], finalLastYear, finalLabel, gap }
 *   formatValue: (v) => string   value with its unit (« 3 nuits », « 1 250 € »)
 *   formatShort: (v) => string   compact value for the axis (« 1,3 k »)
 *   ariaLabel:   string          the answer, read by a screen reader in place of the drawing
 */
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Box } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { chart as c } from '../utils/chartColors';

const toMs = (iso) => Date.parse(`${iso}T00:00:00Z`);
const DATE_LONG = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const MONTH_SHORT = new Intl.DateTimeFormat('fr-FR', { month: 'short', timeZone: 'UTC' });
const dateLong = (iso) => DATE_LONG.format(new Date(toMs(iso)));
const yearBefore = (iso) => `${Number(iso.slice(0, 4)) - 1}${iso.slice(4)}`;

// 1, 2, 5 × 10ⁿ — the step of the value axis, so its labels stay round.
function niceStep(raw) {
  const pow = 10 ** Math.floor(Math.log10(raw));
  const f = raw / pow;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * pow;
}

function runsOf(points, key) {
  const out = [];
  let run = [];
  points.forEach((p) => {
    if (p[key] == null) {
      if (run.length) out.push(run);
      run = [];
    } else run.push(p);
  });
  if (run.length) out.push(run);
  return out;
}

export default function PaceCurveChart({ curve, formatValue, formatShort, ariaLabel }) {
  const theme = useTheme();
  const box = useRef(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState(null);
  // A new curve (another month, measure or horizon) drops the reading of the previous one: a tap leaves no pointer-leave behind.
  useEffect(() => { setHover(null); }, [curve]);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const read = () => setWidth(el.clientWidth);
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const W = Math.max(320, width || 760);
  const compact = W < 600;
  const H = compact ? 230 : 260;
  const L = compact ? 36 : 50;
  const R = 14;
  const T = 12;
  const B = 28;
  const start = toMs(curve.from);
  const end = toMs(curve.to);
  const X = (iso) => L + ((W - L - R) * (toMs(iso) - start)) / (end - start);

  const peak = Math.max(curve.finalLastYear || 0, ...curve.points.map((p) => Math.max(p.current || 0, p.lastYear || 0)));
  const step = niceStep(Math.max(peak, 1) * 1.1 / 4);
  const max = step * 4;
  const Y = (v) => H - B - ((H - T - B) * v) / max;

  const toneColor = (tone) => ({ success: theme.palette.success.main, error: theme.palette.error.main }[tone] || c.tick);
  const path = (run, key) => run.map((p, i) => `${i ? 'L' : 'M'}${X(p.date).toFixed(1)} ${Y(p[key]).toFixed(1)}`).join(' ');

  const monthTicks = [];
  const every = compact ? 4 : 3;
  const first = new Date(start);
  for (let i = 0, d = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + (first.getUTCDate() > 1 ? 1 : 0), 1)); d.getTime() <= end; i += 1, d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) {
    if (i % every === 0) {
      const iso = d.toISOString().slice(0, 10);
      monthTicks.push({ iso, label: `${MONTH_SHORT.format(d)}${d.getUTCMonth() === 0 || i === 0 ? ` ${String(d.getUTCFullYear()).slice(2)}` : ''}` });
    }
  }

  const todayPoint = curve.points.find((p) => p.date === curve.today);
  const todayInside = curve.today >= curve.from && curve.today <= curve.to;
  const bandX = X(curve.stayFrom);

  const read = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const px = ((event.clientX - rect.left) / rect.width) * W;
    const at = start + ((px - L) / (W - L - R)) * (end - start);
    let best = curve.points[0];
    curve.points.forEach((p) => { if (Math.abs(toMs(p.date) - at) < Math.abs(toMs(best.date) - at)) best = p; });
    setHover({ point: best, left: Math.max(0, Math.min(rect.width - 210, event.clientX - rect.left + 10)) });
  };

  return (
    <Box ref={box} sx={{ position: 'relative', width: '100%' }}>
      <svg role="img" aria-label={ariaLabel} viewBox={`0 0 ${W} ${H}`} style={{ display: 'block', width: '100%', height: H, touchAction: 'pan-y' }}>
        {[0, 1, 2, 3, 4].map((i) => (
          <g key={i}>
            <line x1={L} x2={W - R} y1={Y(step * i)} y2={Y(step * i)} stroke={c.grid} />
            <text x={L - 6} y={Y(step * i) + 4} textAnchor="end" fontSize={10} fill={c.tick}>{formatShort(step * i)}</text>
          </g>
        ))}
        {monthTicks.map((t) => (
          <text key={t.iso} x={X(t.iso)} y={H - 9} textAnchor="middle" fontSize={10} fill={c.tick}>{t.label}</text>
        ))}
        <rect x={bandX} y={T} width={Math.max(0, W - R - bandX)} height={H - T - B} fill={c.band} opacity={0.6} data-testid="pace-stay-band" />
        {W - R - bandX >= 110 && <text x={bandX + 6} y={T + 14} fontSize={10} fill={c.tick}>période du séjour</text>}
        {runsOf(curve.points, 'lastYear').map((run) => (
          <path key={run[0].date} d={path(run, 'lastYear')} fill="none" stroke={c.lastYearEdge} strokeWidth={2} strokeDasharray="5 4" data-testid="pace-last-year-line" />
        ))}
        {runsOf(curve.points, 'current').map((run) => (
          <path key={run[0].date} d={path(run, 'current')} fill="none" stroke={c.current} strokeWidth={2.6} data-testid="pace-current-line" />
        ))}
        {curve.finalLastYear != null && (
          <g data-testid="pace-final-marker">
            <circle cx={X(curve.to)} cy={Y(curve.finalLastYear)} r={4} fill="#fff" stroke={c.lastYearEdge} strokeWidth={2} />
            <text x={X(curve.to) - 6} y={compact ? Y(curve.finalLastYear) + 18 : Y(curve.finalLastYear) - 8} textAnchor="end" fontSize={10.5} fill={c.tick}>
              {compact ? 'final N-1 : ' : "final l'an dernier : "}{curve.finalLabel}
            </text>
          </g>
        )}
        {todayInside && (
          <g data-testid="pace-today">
            <line x1={X(curve.today)} x2={X(curve.today)} y1={T} y2={H - B} stroke={c.today} strokeWidth={1.5} strokeDasharray="2 3" />
            {todayPoint && todayPoint.current != null && <circle cx={X(curve.today)} cy={Y(todayPoint.current)} r={4.5} fill={c.current} />}
            {curve.gap && todayPoint && todayPoint.lastYear != null && (
              <g data-testid="pace-gap">
                <circle cx={X(curve.today)} cy={Y(todayPoint.lastYear)} r={3.5} fill="#fff" stroke={c.lastYearEdge} strokeWidth={2} />
                <line x1={X(curve.today) + 6} x2={X(curve.today) + 6} y1={Y(todayPoint.current)} y2={Y(todayPoint.lastYear)} stroke={toneColor(curve.gap.tone)} strokeWidth={3} />
                <text x={X(curve.today) + 12} y={(Y(todayPoint.current) + Y(todayPoint.lastYear)) / 2 + 4} fontSize={11} fontWeight={600} fill={toneColor(curve.gap.tone)}>{curve.gap.label}</text>
              </g>
            )}
            <text x={X(curve.today)} y={T + 28} textAnchor="middle" fontSize={10} fontWeight={600} fill={c.today}>aujourd'hui</text>
          </g>
        )}
        <rect x={L} y={T} width={W - L - R} height={H - T - B} fill="transparent" data-testid="pace-curve-hit" onPointerMove={read} onPointerDown={read} onPointerLeave={(e) => { if (e.pointerType === 'mouse') setHover(null); }} />
      </svg>
      {hover && (
        <Box data-testid="pace-curve-tooltip" sx={{ position: 'absolute', top: 6, left: hover.left, pointerEvents: 'none', bgcolor: c.tooltip, color: '#fff', px: 1.25, py: 0.75, borderRadius: '8px', fontSize: 12, lineHeight: 1.5, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
          <Box sx={{ fontWeight: 700 }}>{dateLong(hover.point.date)}</Box>
          {hover.point.current != null && <Box>Réservé : {formatValue(hover.point.current)}</Box>}
          {hover.point.lastYear != null && <Box>L'an dernier au {dateLong(yearBefore(hover.point.date))} : {formatValue(hover.point.lastYear)}</Box>}
        </Box>
      )}
    </Box>
  );
}
