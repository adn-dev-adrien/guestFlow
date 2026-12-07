/**
 * useCheckOnReturn — calls `check` when the page comes back into view (tab shown again, window refocused, page restored
 * from the back/forward cache), at most once per `minIntervalMs` of successful runs, the window starting at mount; never
 * while hidden, never twice at once. A run that fails (`check` resolves to `false` or throws) does not open a new window,
 * so the next return tries again — a Mac waking before its Wi-Fi must not stay stale another 12 hours
 * (specs/planning/calendar-property-parity.md rule 37).
 *
 * @param {() => (boolean|void|Promise<boolean|void>)} check what to run on return; the latest function is always the one
 *   called; `false` (or a rejection) means it failed
 * @param {number} minIntervalMs minimum gap between two runs
 */
import { useEffect, useRef } from 'react';

export const CALENDAR_CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000;

export default function useCheckOnReturn(check, minIntervalMs) {
  const latest = useRef(check);
  latest.current = check;
  useEffect(() => {
    let lastRun = Date.now();
    let running = false;
    const run = async () => {
      if (running || document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastRun < minIntervalMs) return;
      running = true;
      try {
        if ((await latest.current()) !== false) lastRun = now;
      } catch {
        // A failed run leaves the window open: the next return tries again.
      } finally {
        running = false;
      }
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
