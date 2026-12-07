/**
 * useKeepInPlace — keeps one element at the same place on screen while the page re-lays itself out after an action on it.
 *
 * A value committed in a field can make the server answer with content ABOVE that field (a property tile that opens, a line
 * that appears): without help the field slides away from under the pointer. Chrome compensates with CSS scroll anchoring;
 * Safari does not. `hold()` records where the element sits in the viewport, then, frame by frame, scrolls the page by the
 * distance the element moved, until the layout has been quiet for `QUIET_MS` (or `MAX_MS` passed). The operator's own scroll
 * (wheel, touch move, a press anywhere — the scrollbar included) ends it at once: the page never fights the hand. A press on
 * the field itself ends the old hold too, and its commit starts a new one from where the field then is.
 *
 * Returns `{ ref, hold }`: put `ref` on the element to keep, call `hold()` right after the action.
 */
import { useCallback, useEffect, useRef } from 'react';

// The server's answer (a placement, then a preview and a quote) lands up to ~1 s after the commit: the hold outlasts it.
const QUIET_MS = 1500;
const MAX_MS = 6000;

export default function useKeepInPlace() {
  const ref = useRef(null);
  const stopRef = useRef(null);

  const stop = useCallback(() => {
    if (stopRef.current) stopRef.current();
    stopRef.current = null;
  }, []);

  const hold = useCallback(() => {
    stop();
    const node = ref.current;
    if (!node || typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') return;
    const anchor = node.getBoundingClientRect().top;
    const started = performance.now();
    let lastMove = started;
    let frame = 0;
    const tick = () => {
      const current = ref.current;
      if (!current || !current.isConnected) { stop(); return; }
      const now = performance.now();
      const drift = current.getBoundingClientRect().top - anchor;
      if (Math.abs(drift) >= 1) {
        window.scrollBy(0, drift);
        lastMove = now;
      }
      if (now - lastMove > QUIET_MS || now - started > MAX_MS) { stop(); return; }
      frame = window.requestAnimationFrame(tick);
    };
    const release = () => stop();
    window.addEventListener('wheel', release, { passive: true });
    window.addEventListener('touchmove', release, { passive: true });
    window.addEventListener('pointerdown', release, { passive: true });
    stopRef.current = () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('wheel', release);
      window.removeEventListener('touchmove', release);
      window.removeEventListener('pointerdown', release);
    };
    frame = window.requestAnimationFrame(tick);
  }, [stop]);

  useEffect(() => stop, [stop]);

  return { ref, hold };
}
