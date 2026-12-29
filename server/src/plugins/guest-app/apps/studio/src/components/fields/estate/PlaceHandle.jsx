/**
 * The handle of a card « À placer » (specs/guest-app/guest-app-estate-map.md rule 19): the card's photo follows the pointer and
 * lands where its dot is when released over the map. Released elsewhere, cancelled or Escape: nothing. Near the top or bottom
 * of the screen the page scrolls, the map being above the list on a phone. Pointer only: the touch on the map stays the other way.
 *
 * Props: `label`, `photo` (url), `disabled`, `pointAt(x, y)` (the map point there, or null), `onDropOver(over)`, `onDrop(position)`.
 */
import { useEffect, useRef, useState } from 'react';
import { Box, Portal } from '@mui/material';
import { DragHandle } from '../../SortableList';

const SLOP_PX = 6;
const TOP_EDGE_PX = 140;
const BOTTOM_EDGE_PX = 80;
const SCROLL_STEP_PX = 10;

export default function PlaceHandle({
  label, photo, disabled, pointAt, onDropOver, onDrop,
}) {
  const [ghost, setGhost] = useState(null);
  const drag = useRef(null);
  const latest = useRef({});
  latest.current = { pointAt, onDropOver };

  const stop = () => {
    if (!drag.current) return;
    cancelAnimationFrame(drag.current.frame);
    window.removeEventListener('keydown', drag.current.onKey);
    drag.current = null;
    setGhost(null);
    latest.current.onDropOver(false);
  };
  useEffect(() => stop, []); // eslint-disable-line react-hooks/exhaustive-deps

  const show = () => {
    const { x, y } = drag.current;
    setGhost({ x, y });
    latest.current.onDropOver(Boolean(latest.current.pointAt(x, y)));
  };
  // Only towards where the pointer went: a drag started low on the screen does not scroll down on its way up.
  const scroll = () => {
    const d = drag.current;
    if (d.moved) {
      const step = (d.y < TOP_EDGE_PX && d.y < d.startY && -SCROLL_STEP_PX)
        || (d.y > window.innerHeight - BOTTOM_EDGE_PX && d.y > d.startY && SCROLL_STEP_PX);
      if (step) { window.scrollBy(0, step); show(); }
    }
    d.frame = requestAnimationFrame(scroll);
  };

  const isMine = (event) => !drag.current || drag.current.pointerId === event.pointerId;
  const start = (event) => {
    // A second finger on the handle leaves the first one's drag alone; Ctrl + click is the context menu, whose release may never come.
    if (disabled || event.button > 0 || event.ctrlKey || !isMine(event)) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    stop();
    const onKey = (e) => { if (e.key === 'Escape') stop(); };
    window.addEventListener('keydown', onKey);
    drag.current = {
      pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, moved: false, onKey,
    };
    drag.current.frame = requestAnimationFrame(scroll);
  };
  const move = (event) => {
    const d = drag.current;
    if (!d || !isMine(event)) return;
    d.x = event.clientX;
    d.y = event.clientY;
    d.moved = d.moved || Math.hypot(d.x - d.startX, d.y - d.startY) > SLOP_PX;
    if (d.moved) show();
  };
  const end = (event) => {
    const d = drag.current;
    if (!d || !isMine(event)) return;
    const position = d.moved ? latest.current.pointAt(event.clientX, event.clientY) : null;
    stop();
    if (position) onDrop(position);
  };
  const lost = (event) => { if (isMine(event)) stop(); };

  return (
    <>
      <DragHandle
        dragging={Boolean(ghost)}
        disabled={disabled}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={lost}
        onLostPointerCapture={lost}
        title={label}
      />
      {ghost ? (
        <Portal>
          {/* The photo floats above the pointer, so that a finger does not hide it; the dot is where the card lands. */}
          <Box data-testid="place-ghost" aria-hidden="true" style={{ left: ghost.x, top: ghost.y }} sx={{ position: 'fixed', zIndex: 'tooltip', width: 0, height: 0, pointerEvents: 'none' }}>
            <Box sx={{ position: 'absolute', left: -25, bottom: 18, width: 50, height: 50, borderRadius: '50%', border: 3, borderColor: 'common.white', bgcolor: 'grey.500', backgroundImage: photo ? `url("${encodeURI(photo)}")` : undefined, backgroundSize: 'cover', backgroundPosition: 'center', boxShadow: 4 }} />
            <Box sx={{ position: 'absolute', left: -1, bottom: 0, width: 2, height: 18, bgcolor: 'common.white', boxShadow: 2 }} />
            <Box sx={{ position: 'absolute', left: -5, top: -5, width: 10, height: 10, borderRadius: '50%', bgcolor: 'primary.main', border: 2, borderColor: 'common.white' }} />
          </Box>
        </Portal>
      ) : null}
    </>
  );
}
