// The operator view of the garage socket (specs/guest-app/guest-app-ev-charging.md rules 4, 16), read every 30 s while the page is visible.
import { useCallback, useEffect, useRef, useState } from 'react';
import guestAppApi from './guestAppApi';

const POLL_MS = 30 * 1000;

export default function useEvCharging() {
  const [view, setView] = useState(null);
  const [error, setError] = useState(false);
  // Only the latest read lands; a failed one keeps the last view.
  const seq = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const body = await guestAppApi.getEvCharging();
      if (mine === seq.current) { setView(body); setError(false); }
    } catch {
      if (mine === seq.current) setError(true);
    }
  }, []);

  useEffect(() => {
    reload();
    const timer = setInterval(() => { if (!document.hidden) reload(); }, POLL_MS);
    return () => { clearInterval(timer); seq.current += 1; };
  }, [reload]);

  return { view, error, reload };
}
