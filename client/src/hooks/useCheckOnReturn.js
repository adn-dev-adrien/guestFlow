/**
 * useCheckOnReturn — calls `check` when the page comes back into view (tab shown again, window refocused, page restored
 * from the back/forward cache), at most once per `minIntervalMs`, the window starting at mount; never while hidden
 * (specs/planning/calendar-property-parity.md rule 37).
 *
 * @param {() => void} check what to run on return; the latest function is always the one called
 * @param {number} minIntervalMs minimum gap between two runs
 */
import { useEffect, useRef } from 'react';

export const CALENDAR_CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000;

export default function useCheckOnReturn(check, minIntervalMs) {
  const latest = useRef(check);
  latest.current = check;
  useEffect(() => {
    let lastRun = Date.now();
    const run = () => {
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastRun < minIntervalMs) return;
      lastRun = now;
      latest.current();
    };
    document.addEventListener('visibilitychange', run);
    window.addEventListener('focus', run);
    window.addEventListener('pageshow', run);
    return () => {
      document.removeEventListener('visibilitychange', run);
      window.removeEventListener('focus', run);
      window.removeEventListener('pageshow', run);
    };
  }, [minIntervalMs]);
}
