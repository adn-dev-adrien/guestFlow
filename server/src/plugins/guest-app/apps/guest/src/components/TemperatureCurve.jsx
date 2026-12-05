/**
 * TemperatureCurve — a 0-1 series drawn smoothed behind its parent's content, with an optional dashed level
 * (specs/guest-app/guest-app-heating-control.md rule 19). The server scaled everything; this only draws. Sized by its
 * parent through a `ResizeObserver`; the line is the ocre of the dark header.
 *
 * Props: `points` (numbers 0 = bottom, 1 = top), `level` (0-1 or null: the dashed line), `label` (accessible name),
 * `top` / `bottom` (fractions of the height left free above and below the drawing, defaults .22 and .12).
 */
import { useEffect, useRef, useState } from 'react';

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

export default function TemperatureCurve({
  points, level = null, label, top = 0.22, bottom = 0.12,
}) {
  const ref = useRef(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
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

  const { w, h } = size;
  const y = (v) => h * (1 - bottom) - v * h * (1 - bottom - top);
  let drawing = null;
  if (w && h && points.length >= 2) {
    const pts = points.map((v, i) => [(i / (points.length - 1)) * w, y(v)]);
    const line = smooth(pts);
    const last = pts[pts.length - 1];
    drawing = (
      <>
        <defs>
          <linearGradient id="tc-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#E8C286" stopOpacity=".34" />
            <stop offset="1" stopColor="#E8C286" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={`${line}L${w},${h}L0,${h}Z`} fill="url(#tc-fill)" />
        {level !== null ? <line className="tc-level" x1="0" x2={w} y1={y(level)} y2={y(level)} stroke="#FBF7EC" strokeOpacity=".45" strokeDasharray="4 5" /> : null}
        <path className="tc-line" d={line} fill="none" stroke="#E8C286" strokeWidth="2.2" strokeLinejoin="round" />
        <circle cx={last[0] - 3} cy={last[1]} r="4.5" fill="#E8C286" stroke="#22301F" strokeWidth="2" />
      </>
    );
  }
  return <svg ref={ref} className="tc" role="img" aria-label={label}>{drawing}</svg>;
}
