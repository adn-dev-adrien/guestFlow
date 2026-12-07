/**
 * useCompositionPreview — the server's live preview of the composition (`POST /api/privatizations/quote`) for the
 * draft the operator keeps editing: asked after a quiet moment (300 ms: the engine runs once per property, then for
 * the tax), only the latest request counts (an older one is aborted, its late answer ignored).
 *
 *   body   the request body, or null while the draft cannot be asked yet (no dates)
 *   hold   true while the draft is not the one to preview yet (a re-placement of the party is on its way): nothing
 *          is asked, the last answer stays on screen as pending, and the release asks for the draft it left
 *          (multi-property-stays rule 33 — an intermediate draft never draws a refusal that moves the page)
 *
 * Returns `{ data, pending, failed, retry }`. `data` is the latest answer and is dropped when a request fails, so
 * the counter never keeps drawing the figures of an older draft next to an error. Nothing is computed here.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../sdk';

export const PREVIEW_DELAY_MS = 300;

export default function useCompositionPreview(body, { hold = false } = {}) {
  const signature = useMemo(() => (body ? JSON.stringify(body) : null), [body]);
  const [state, setState] = useState({ data: null, pending: false, failed: false });
  const [attempt, setAttempt] = useState(0);
  const seqRef = useRef(0);

  useEffect(() => {
    seqRef.current += 1;
    const seq = seqRef.current;
    if (!signature) {
      setState({ data: null, pending: false, failed: false });
      return undefined;
    }
    if (hold) {
      setState((prev) => ({ ...prev, pending: true }));
      return undefined;
    }
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    setState((prev) => ({ ...prev, pending: true }));
    const timer = setTimeout(() => {
      api.previewPrivatizationQuote(JSON.parse(signature), { signal: controller ? controller.signal : undefined })
        .then((data) => { if (seq === seqRef.current) setState({ data, pending: false, failed: false }); })
        .catch((error) => {
          if (seq !== seqRef.current || (error && error.name === 'AbortError')) return;
          setState({ data: null, pending: false, failed: true });
        });
    }, PREVIEW_DELAY_MS);
    return () => { clearTimeout(timer); if (controller) controller.abort(); };
  }, [signature, attempt, hold]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...state, retry };
}
