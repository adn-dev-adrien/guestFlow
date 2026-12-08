/**
 * CurveChart — one or several 0-1 series drawn smoothed behind their parent's content, with degree marks in a right
 * gutter, dashed named levels and a touch reading (specs/guest-app/guest-app-heating-control.md rules 19, 21, 22).
 * The server scaled and wrote everything; this only draws and listens. Sized by its parent through a `ResizeObserver`;
 * the parent (the « host ») receives the pointer and keyboard.
 *
 * Props:
 * - `series`  `[{ id, points }]`  points 0 = bottom, 1 = top, sharing their x positions (even spacing). The first series
 *   carries the fill and the live dot.
 * - `levels`  `[{ y, label }]`    dashed horizontal lines, their name right-aligned just above them.
 * - `ticks`   `[{ y, label }]`    degree marks written in the gutter, no grid line.
 * - `label`   accessible name of the drawing.
 * - `top` / `bottom`              fractions of the height left free above and below the drawing (defaults .22 and .12).
 * - `onInspect(index | null)`     the reading: the nearest point while touched, slid across, or moved with ← / →;
 *   `null` when it closes (touch outside the host, Escape, blur). Absent → the chart is not touchable.
 *
 * Colours come from CSS variables of the host: `--cc-line`, `--cc-fill`, `--cc-level`, `--cc-text`, `--cc-guide`
 * (and `--cc-halo`, the colour behind the drawing, for the level's name and the dot's ring).
 * When touchable, the host is made focusable and given `aria-label`; give it `touch-action: pan-y` so a vertical swipe
 * still scrolls the page.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react';

const GUTTER = 40;

/** A Catmull-Rom spline through the points, as cubic Béziers: smooth, never leaving the hourly values by much. */
function smooth(pts) {
  if (pts.length < 2) return '';
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[i - 1] || pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}

export default function CurveChart({
  series, levels = [], ticks = [], label, top = 0.22, bottom = 0.12, onInspect,
}) {
  const ref = useRef(null);
  const gradient = `cc-${useId().replace(/:/g, '')}`;
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [index, setIndex] = useState(null);
  const current = useRef(null);
  const inspect = useRef(onInspect);
  inspect.current = onInspect;
  const count = series.length ? series[0].points.length : 0;
  const touchable = typeof onInspect === 'function' && count >= 2;

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const move = useCallback((next) => {
    if (next === current.current) return;
    current.current = next;
    setIndex(next);
    if (inspect.current) inspect.current(next);
  }, []);

  useEffect(() => {
    const svg = ref.current;
    const host = svg && svg.parentElement;
    if (!touchable || !host) return undefined;
    let sliding = false;
    const nearest = (clientX) => {
      const plot = Math.max(1, host.clientWidth - GUTTER);
      const x = Math.max(0, Math.min(plot, clientX - host.getBoundingClientRect().left));
      return Math.max(0, Math.min(count - 1, Math.round((x / plot) * (count - 1))));
    };
    const down = (e) => {
      move(nearest(e.clientX));
      sliding = true;
      if (host.setPointerCapture) {
        try { host.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer has no capture */ }
      }
    };
    const slide = (e) => { if (sliding) move(nearest(e.clientX)); };
    const stop = () => { sliding = false; };
    const cancel = () => { sliding = false; move(null); };
    const key = (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const from = current.current === null ? count - 1 : current.current;
        move(Math.max(0, Math.min(count - 1, from + (e.key === 'ArrowLeft' ? -1 : 1))));
      } else if (e.key === 'Escape') move(null);
    };
    const outside = (e) => {
      if (current.current !== null && !e.composedPath().includes(host)) move(null);
    };
    const escape = (e) => { if (e.key === 'Escape' && current.current !== null) move(null); };
    const close = () => move(null);
    const hadTabIndex = host.hasAttribute('tabindex');
    if (!hadTabIndex) host.tabIndex = 0;
    host.setAttribute('role', 'group');
    host.setAttribute('aria-label', label || '');
    host.addEventListener('pointerdown', down);
    host.addEventListener('pointermove', slide);
    host.addEventListener('pointerup', stop);
    host.addEventListener('pointercancel', cancel);
    host.addEventListener('keydown', key);
    host.addEventListener('blur', close);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      host.removeEventListener('pointerdown', down);
      host.removeEventListener('pointermove', slide);
      host.removeEventListener('pointerup', stop);
      host.removeEventListener('pointercancel', cancel);
      host.removeEventListener('keydown', key);
      host.removeEventListener('blur', close);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
      if (!hadTabIndex) host.removeAttribute('tabindex');
      host.removeAttribute('role');
      host.removeAttribute('aria-label');
    };
  }, [touchable, count, move, label]);

  // A reload that changes the points (or removes the curve) closes the reading, so the page never shows a stale one.
  useEffect(() => () => {
    if (current.current === null) return;
    current.current = null;
    setIndex(null);
    if (inspect.current) inspect.current(null);
  }, [count]);

  const { w, h } = size;
  const plot = w - GUTTER;
  const y = (v) => h * (1 - bottom) - v * h * (1 - bottom - top);
  let drawing = null;
  if (w && h && count >= 2) {
    const drawn = series.map((s) => ({ id: s.id, pts: s.points.map((v, i) => [(i / (count - 1)) * plot, y(v)]) }));
    const lines = drawn.map((s) => ({ id: s.id, d: smooth(s.pts) }));
    const last = drawn[0].pts[count - 1];
    const read = index !== null && index < count ? index : null;
    drawing = (
      <>
        <defs>
          <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" className="cc-fill-top" />
            <stop offset="1" className="cc-fill-bottom" />
          </linearGradient>
        </defs>
        {ticks.map((t) => <text key={t.label} className="cc-tick" x={w - 12} y={y(t.y) + 4} textAnchor="end">{t.label}</text>)}
        <path d={`${lines[0].d}L${plot},${h}L0,${h}Z`} fill={`url(#${gradient})`} />
        {levels.map((l) => (
          <g key={l.label}>
            <line className="cc-level" x1="0" x2={plot} y1={y(l.y)} y2={y(l.y)} />
            <text className="cc-level-name" x={w - 12} y={y(l.y) - 7} textAnchor="end">{l.label}</text>
          </g>
        ))}
        {lines.map((l) => <path key={l.id} className="cc-line" d={l.d} />)}
        {read === null ? <circle className="cc-dot" cx={last[0] - 3} cy={last[1]} r="4.5" /> : (
          <g className="cc-in">
            <line className="cc-guide" x1={drawn[0].pts[read][0]} x2={drawn[0].pts[read][0]} y1={h * top - 18} y2={h * (1 - bottom)} />
            {drawn.map((s) => <circle key={s.id} className="cc-dot cc-dot-read" cx={Math.min(s.pts[read][0], plot - 3)} cy={s.pts[read][1]} r="6" />)}
          </g>
        )}
      </>
    );
  }
  return touchable
    ? <svg ref={ref} className="cc" aria-hidden="true">{drawing}</svg>
    : <svg ref={ref} className="cc" role="img" aria-label={label}>{drawing}</svg>;
}
