/**
 * useMonthDataCache — per-month data for a month-by-month view (specs/planning/calendar-property-parity.md rule 15).
 *
 * A month is fetched once, the first time its block asks for it (`ensure`), and kept for as long as the
 * `scopeKey` (the logement shown) stays the same. Changing the scope drops every entry and aborts what is
 * in flight; a response that comes back for a scope or a month that is no longer shown is ignored, so a
 * slow answer can never overwrite a newer one.
 *
 * `check()` (rule 37) asks `loadStamps` for the stamp of every month already loaded for the current scope — one request —
 * and fetches again only the months whose stamp differs from the one their data carries. A refetched month keeps
 * showing its old data until the new answer replaces it; a failed refetch, or a failed check, leaves everything as it
 * was. Without `loadStamps`, `check()` does nothing.
 *
 * @param {string|number} scopeKey what the data is about (a logement id, 'all'…)
 * @param {(year:number, month:number, signal:AbortSignal) => Promise<any>} loadMonth month is 0-based
 * @param {object} [options]
 * @param {(months: Array<{year:number, month:number}>, signal:AbortSignal) => Promise<Record<string,string>>} [options.loadStamps]
 *   the current stamp of each month, keyed `${year}-${month}`
 * @param {(data:any) => string|undefined} [options.stampOf] the stamp a month's data carries (default `data.stamp`)
 * @returns {{
 *   scopeKey: string|number,
 *   entries: Record<string, {status:'loading'|'ready'|'error', data?:any, error?:Error}>, // keyed `${year}-${month}`
 *   ensure: (year:number, month:number) => void,
 *   retry: (year:number, month:number) => void,
 *   check: () => Promise<void>,
 * }}
 */
import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react';

const storeKey = (scope, year, month) => `${scope}|${year}-${month}`;

const defaultStampOf = (data) => data && data.stamp;

export default function useMonthDataCache(scopeKey, loadMonth, options = {}) {
  const store = useRef(new Map());
  const controllers = useRef(new Map());
  const [version, bump] = useReducer((n) => n + 1, 0);
  const scopeRef = useRef(scopeKey);
  scopeRef.current = scopeKey;
  const loadRef = useRef(loadMonth);
  loadRef.current = loadMonth;
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const checking = useRef(null);

  const start = useCallback((year, month, { keepData = false } = {}) => {
    const scope = String(scopeRef.current);
    for (const key of [...store.current.keys()]) {
      if (!key.startsWith(`${scope}|`)) {
        const stale = controllers.current.get(key);
        if (stale) stale.abort();
        controllers.current.delete(key);
        store.current.delete(key);
      }
    }
    const key = storeKey(scope, year, month);
    const controller = new AbortController();
    const previous = controllers.current.get(key);
    if (previous) previous.abort();
    controllers.current.set(key, controller);
    if (!keepData) {
      store.current.set(key, { status: 'loading' });
      bump();
    }
    const settle = (entry) => {
      if (controller.signal.aborted || controllers.current.get(key) !== controller) return;
      controllers.current.delete(key);
      store.current.set(key, entry);
      bump();
    };
    let pending;
    try { pending = Promise.resolve(loadRef.current(year, month, controller.signal)); } catch (error) { pending = Promise.reject(error); }
    pending.then(
      (data) => settle({ status: 'ready', data }),
      (error) => {
        if (!keepData) return settle({ status: 'error', error });
        if (controllers.current.get(key) === controller) controllers.current.delete(key);
        return undefined;
      },
    );
  }, []);

  const ensure = useCallback((year, month) => {
    if (!store.current.has(storeKey(String(scopeRef.current), year, month))) start(year, month);
  }, [start]);

  const retry = useCallback((year, month) => {
    const key = storeKey(String(scopeRef.current), year, month);
    const running = controllers.current.get(key);
    if (running) running.abort();
    controllers.current.delete(key);
    store.current.delete(key);
    start(year, month);
  }, [start]);

  const check = useCallback(async () => {
    const { loadStamps, stampOf = defaultStampOf } = optionsRef.current;
    if (!loadStamps) return true;
    const scope = String(scopeRef.current);
    const prefix = `${scope}|`;
    const months = [];
    store.current.forEach((entry, key) => {
      if (!key.startsWith(prefix) || entry.status !== 'ready') return;
      const [year, month] = key.slice(prefix.length).split('-').map(Number);
      months.push({ year, month });
    });
    if (!months.length) return true;
    if (checking.current) checking.current.abort();
    const controller = new AbortController();
    checking.current = controller;
    let stamps;
    try { stamps = await loadStamps(months, controller.signal); } catch { return false; }
    if (controller.signal.aborted || String(scopeRef.current) !== scope) return false;
    checking.current = null;
    months.forEach(({ year, month }) => {
      const entry = store.current.get(storeKey(scope, year, month));
      const fresh = stamps && stamps[`${year}-${month}`];
      if (!entry || entry.status !== 'ready' || !fresh || fresh === stampOf(entry.data)) return;
      start(year, month, { keepData: true });
    });
    return true;
  }, [start]);

  useEffect(() => () => {
    if (checking.current) checking.current.abort();
    controllers.current.forEach((controller) => controller.abort());
    controllers.current.clear();
    store.current.clear();
  }, []);

  const entries = useMemo(() => {
    const prefix = `${scopeKey}|`;
    const out = {};
    store.current.forEach((entry, key) => { if (key.startsWith(prefix)) out[key.slice(prefix.length)] = entry; });
    return out;
    // `version` is the change signal of the mutable store.
  }, [version, scopeKey]);

  return { scopeKey, entries, ensure, retry, check };
}
