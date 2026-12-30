/**
 * EstateSheet — the card over a live map (specs/guest-app/guest-app-estate-map.md rules 7, 8). On the phone a sheet with two heights
 * that follows the finger; from 900 px a side panel. Not a modal: the map stays usable behind it.
 *
 * Props: `shown`, `side` (side panel), `title`, `teaser`, `contentKey` (a new value scrolls the body back up), `onClose()`,
 * `footer` (stays visible at both heights), `children`.
 */
import { useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import { useT } from '../i18n';

export default function EstateSheet({
  shown, side, title, teaser, contentKey, onClose, footer, children,
}) {
  const t = useT();
  const [full, setFull] = useState(false);
  const sheet = useRef(null);
  const body = useRef(null);
  const drag = useRef(null);
  const dragged = useRef(false);
  const touchY = useRef(0);

  useEffect(() => {
    if (!shown) {
      setFull(false);
      body.current?.querySelectorAll('video').forEach((video) => video.pause());
      return;
    }
    if (sheet.current && !sheet.current.contains(document.activeElement)) sheet.current.focus({ preventScroll: true });
  }, [shown]);
  useEffect(() => { if (body.current) body.current.scrollTop = 0; }, [contentKey]);

  const expand = () => { if (!full) setFull(true); };
  // How far down the half height sits: 45 % of the page (the sheet is 92 % of it and shows 47 %).
  const half = () => sheet.current.parentElement.clientHeight * 0.45;
  const place = (y) => {
    const el = sheet.current;
    el.classList.toggle('dragging', y !== null);
    el.style.transform = y === null ? '' : `translateY(${y}px)`;
    if (y === null) el.style.removeProperty('--drag');
    else el.style.setProperty('--drag', `${Math.min(y, half())}px`);
  };

  const onPointerDown = (e) => {
    if (side || e.target.closest('.est-close')) return;
    dragged.current = false;
    // On what was pressed, not on the header: the handle must still receive its click.
    e.target.setPointerCapture?.(e.pointerId);
    const from = full ? 0 : half();
    drag.current = {
      from, start: e.clientY, y: from, last: e.clientY, t: performance.now(), v: 0, moved: false,
    };
  };
  const onPointerMove = (e) => {
    const d = drag.current;
    if (!d) return;
    if (!d.moved) {
      if (Math.abs(e.clientY - d.start) < 6) return;
      d.moved = true;
      dragged.current = true;
    }
    const now = performance.now();
    d.v = (e.clientY - d.last) / Math.max(1, now - d.t);
    d.last = e.clientY;
    d.t = now;
    d.y = Math.max(0, d.from + e.clientY - d.start);
    place(d.y);
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d || !d.moved) return;
    place(null);
    const projected = d.y + d.v * 180;
    if (projected > half() + sheet.current.offsetHeight * 0.18) onClose();
    else setFull(projected < half() / 2);
  };

  // A drag that ends on the handle is followed by its click, which would undo it.
  const toggle = (e) => { if (e.detail === 0 || !dragged.current) setFull((v) => !v); };

  return (
    <div
      ref={sheet}
      className={`est-sheet${side ? ' side' : ''}${shown ? ' show' : ''}${full ? ' full' : ''}`}
      role="dialog"
      aria-labelledby="est-sheet-title"
      tabIndex={-1}
      inert={!shown}
      aria-hidden={shown ? undefined : true}
    >
      <div className="est-head" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
        {side ? null : (
          <button type="button" className="est-grab" aria-expanded={full} aria-label={t(full ? 'estate.reduce' : 'estate.expand')} onClick={toggle}><span /></button>
        )}
        <div className="est-title">
          <div>
            <h2 id="est-sheet-title">{title}</h2>
            {teaser ? <p>{teaser}</p> : null}
          </div>
          <button type="button" className="x est-close" aria-label={t('common.close')} onClick={onClose}><Icon name="x" /></button>
        </div>
      </div>
      <div
        ref={body}
        className="est-body"
        onFocus={expand}
        onWheel={(e) => { if (e.deltaY > 0) expand(); }}
        onTouchStart={(e) => { touchY.current = e.touches[0].clientY; }}
        onTouchMove={(e) => { if (touchY.current - e.touches[0].clientY > 14) expand(); }}
      >
        {children}
      </div>
      {footer}
    </div>
  );
}
