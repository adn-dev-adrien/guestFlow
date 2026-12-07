/**
 * useRefreshOnReturn — calls `refresh` when the page comes back into view (tab shown again, window refocused), at most
 * once per `minIntervalMs` (specs/planning/calendar-property-parity.md rule 37).
 *
 * @param {() => void} refresh what to run on return; the latest function is always the one called
 * @param {number} [minIntervalMs=60000] minimum gap between two runs
 */
import { useEffect, useRef } from 'react';

export default function useRefreshOnReturn(refresh, minIntervalMs = 60000) {
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    let lastRun = Date.now();
    const run = () => {
      const now = Date.now();
      if (now - lastRun < minIntervalMs) return;
      lastRun = now;
      latest.current();
    };
    const onVisible = () => { if (document.visibilityState === 'visible') run(); };
    window.addEventListener('focus', run);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', run);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [minIntervalMs]);
}
