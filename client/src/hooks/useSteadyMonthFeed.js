/**
 * useSteadyMonthFeed — the month feed of the stacked-month calendar ON A PHONE, where only the finger moves what
 * is on screen (specs/planning/cumulative-month-calendar.md, « Phone scrolling », rules 15-21).
 *
 * It decides WHICH months are drawn and WHEN, and it is the only writer of the scroller's `scrollTop`:
 *  - rule 15: writes happen only for the opening placement, the compensation of a month inserted above and
 *    « Aujourd'hui »; each write records the position it produced so the scroll event it triggers is ignored.
 *  - rule 16: a month is drawn only once its cache entry has landed (`ready` or `error`); below the last drawn
 *    month a landed month is appended at once, even under a finger.
 *  - rule 17: a landed month above waits until the list is at rest (no touch, no operator scroll for 120 ms),
 *    then goes in with the position shifted by the height added, measured on the former first block.
 *  - rule 18: only the opening month is asked first; it is drawn and placed before paint (today row under the
 *    sticky header, else the month title); then one month a side is asked until 4 `[data-agenda-row]` sit hidden
 *    above and below, at most 12 months a side.
 *  - rule 19: afterwards only operator scrolling asks (less than 1.5 box heights left on a side, at most 2 in
 *    flight per side); a landing never asks.
 *  - rule 21: `goToday` scrolls to today's row/title when its month is drawn, else restarts the opening there;
 *    a change of `cache.scopeKey` restarts the opening on the month that was in view.
 *
 * Inputs: { cache ({ scopeKey, entries, ensure }, from useMonthDataCache), initialMonth?, today? ('YYYY-MM-DD'),
 *           todaySelector?, onVisibleMonthChange? }.
 * Outputs: { months: {year, month}[] (drawn, oldest first, all landed), opened (the opening month is drawn),
 *            scrollRef (the scroll box), tailRef (the spacer below the last month, sized to the box),
 *            handleScroll (the box's onScroll), goToday }.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

const STICKY_TITLE_CLEARANCE = 48;
const REST_MS = 120;
const ASK_AHEAD_BOXES = 1.5;
const MAX_IN_FLIGHT = 2;
const HIDDEN_ROWS = 4;
const OPENING_MAX_MONTHS = 12;
const AGENDA_ROW = '[data-agenda-row]';

const toIndex = (year, month) => year * 12 + month;
const fromIndex = (i) => ({ year: Math.floor(i / 12), month: i % 12 });
const keyOf = (i) => { const { year, month } = fromIndex(i); return `${year}-${month}`; };

// Below a block's sticky header (title, plus the weekday names when the caller adds them).
export function titleClearance(block) {
  const header = block && block.firstElementChild;
  return Math.max(STICKY_TITLE_CLEARANCE, header ? header.getBoundingClientRect().height + 4 : 0);
}

function prefersReducedMotion() {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export default function useSteadyMonthFeed({ cache, initialMonth, today, todaySelector, onVisibleMonthChange }) {
  const { scopeKey, entries, ensure } = cache;
  const [range, setRange] = useState(null);
  const [epoch, setEpoch] = useState(0);
  const scrollRef = useRef(null);
  const tailRef = useRef(null);

  const rangeRef = useRef(null);
  const startRef = useRef(0);
  const upAskedRef = useRef(0);
  const downAskedRef = useRef(0);
  const openingRef = useRef(false);
  const placeRef = useRef(false);
  const compRef = useRef(null);
  const touchingRef = useRef(false);
  const lastScrollRef = useRef(0);
  const restTimerRef = useRef(0);
  const frameRef = useRef(0);
  const ownTopRef = useRef(null);
  const viewedRef = useRef(null);
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const todayRef = useRef(today);
  todayRef.current = today;
  const selectorRef = useRef(todaySelector);
  selectorRef.current = todaySelector;
  const onVisibleRef = useRef(onVisibleMonthChange);
  onVisibleRef.current = onVisibleMonthChange;
  const ensureRef = useRef(ensure);
  ensureRef.current = ensure;

  const currentMonthIndex = useCallback(() => {
    if (todayRef.current) {
      const [y, m] = todayRef.current.split('-').map(Number);
      return toIndex(y, m - 1);
    }
    const now = new Date();
    return toIndex(now.getFullYear(), now.getMonth());
  }, []);

  const commit = useCallback((next) => {
    rangeRef.current = next;
    setRange(next);
  }, []);

  const ask = useCallback((i) => {
    const { year, month } = fromIndex(i);
    ensureRef.current(year, month);
  }, []);

  // The only writes to the scroller's position; each remembers what it produced (rule 15).
  const write = useCallback((top) => {
    const el = scrollRef.current;
    if (!el) return;
    const before = el.scrollTop;
    el.scrollTop = Math.max(0, top);
    ownTopRef.current = el.scrollTop !== before ? el.scrollTop : null;
  }, []);

  const atRest = () => !touchingRef.current && Date.now() - lastScrollRef.current > REST_MS;

  const hiddenRows = useCallback(() => {
    const el = scrollRef.current;
    const box = el.getBoundingClientRect();
    let above = 0;
    let below = 0;
    el.querySelectorAll(AGENDA_ROW).forEach((row) => {
      const r = row.getBoundingClientRect();
      if (r.bottom <= box.top) above += 1;
      else if (r.top >= box.bottom) below += 1;
    });
    return { above, below };
  }, []);

  const reportVisible = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top;
    for (const block of el.querySelectorAll('[data-month-anchor]')) {
      if (block.getBoundingClientRect().bottom > top + titleClearance(block)) {
        const [year, month] = block.getAttribute('data-month-anchor').split('-').map(Number);
        const last = viewedRef.current;
        if (!last || last.year !== year || last.month !== month) {
          viewedRef.current = { year, month };
          if (onVisibleRef.current) onVisibleRef.current({ year, month });
        }
        return;
      }
    }
  }, []);

  const restTimerFire = useRef(null);
  // « Aujourd'hui »'s smooth scroll is the list's own move: its scroll events ask for nothing until it rests.
  const smoothRef = useRef(false);
  const scheduleRest = useCallback(() => {
    clearTimeout(restTimerRef.current);
    restTimerRef.current = setTimeout(() => restTimerFire.current && restTimerFire.current(), REST_MS + 10);
  }, []);

  // Opening (rule 18): one month a side at a time until enough rows are hidden on each side.
  const fillOpening = useCallback((first, last) => {
    if (!openingRef.current) return;
    const { above, below } = hiddenRows();
    const start = startRef.current;
    const needDown = below < HIDDEN_ROWS && downAskedRef.current - start < OPENING_MAX_MONTHS;
    const needUp = above < HIDDEN_ROWS && start - upAskedRef.current < OPENING_MAX_MONTHS;
    if (needDown && downAskedRef.current === last) { downAskedRef.current += 1; ask(downAskedRef.current); }
    if (needUp && upAskedRef.current === first) { upAskedRef.current -= 1; ask(upAskedRef.current); }
    if (!needDown && !needUp) openingRef.current = false;
  }, [ask, hiddenRows]);

  // What landed goes in: the opening month, months below at once, months above only at rest (rules 16-18).
  const process = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const landed = (i) => { const e = entriesRef.current[keyOf(i)]; return Boolean(e) && e.status !== 'loading'; };
    const current = rangeRef.current;
    if (!current) {
      if (landed(startRef.current)) {
        openingRef.current = true;
        commit({ first: startRef.current, last: startRef.current });
      }
      return;
    }
    let { first, last } = current;
    let changed = false;
    while (landed(last + 1)) { last += 1; changed = true; }
    if (landed(first - 1)) {
      if (atRest()) {
        const former = el.querySelector('[data-month-anchor]');
        if (former) compRef.current = { el: former, top: former.getBoundingClientRect().top };
        while (landed(first - 1)) { first -= 1; changed = true; }
      } else {
        scheduleRest();
      }
    }
    if (changed) {
      commit({ first, last });
      return;
    }
    fillOpening(first, last);
  }, [commit, fillOpening, scheduleRest]);
  // From the rest timer the rest check, the insertion and its compensation must happen in the SAME task:
  // a default-lane render would land later, possibly under a finger put down meanwhile (rule 15).
  restTimerFire.current = () => {
    if (atRest()) smoothRef.current = false;
    flushSync(() => process());
  };

  // (Re)start the opening on a month: nothing drawn but a loading line until it lands.
  const begin = useCallback((index) => {
    const { year, month } = fromIndex(index);
    startRef.current = index;
    upAskedRef.current = index;
    downAskedRef.current = index;
    openingRef.current = false;
    placeRef.current = true;
    compRef.current = null;
    ownTopRef.current = null;
    viewedRef.current = { year, month };
    rangeRef.current = null;
    setRange(null);
    setEpoch((n) => n + 1);
    ask(index);
  }, [ask]);

  useLayoutEffect(() => {
    const start = initialMonth ? toIndex(initialMonth.year, initialMonth.month) : currentMonthIndex();
    begin(start);
    // Opened once; a later `initialMonth` is not a request to move.
  }, []);

  // Another scope (a logement) reopens on the month that was in view (rule 21).
  const scopeRef = useRef(scopeKey);
  useLayoutEffect(() => {
    if (scopeRef.current === scopeKey) return;
    scopeRef.current = scopeKey;
    const viewed = viewedRef.current;
    begin(viewed ? toIndex(viewed.year, viewed.month) : currentMonthIndex());
  }, [scopeKey, begin, currentMonthIndex]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (tailRef.current) tailRef.current.style.minHeight = `${el.clientHeight}px`;
    if (placeRef.current && rangeRef.current) {
      placeRef.current = false;
      const selector = selectorRef.current;
      const row = selector && startRef.current === currentMonthIndex() ? el.querySelector(selector) : null;
      if (row) {
        const clearance = titleClearance(row.closest('[data-month-anchor]'));
        write(row.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - clearance);
      } else {
        write(0);
      }
      reportVisible();
    }
    const comp = compRef.current;
    if (comp) {
      compRef.current = null;
      const delta = comp.el.getBoundingClientRect().top - comp.top;
      if (delta) write(el.scrollTop + delta);
    }
    process();
  }, [range, entries, epoch, process, write, reportVisible, currentMonthIndex]);

  // Touch tracking: a finger down means the list is never at rest (rule 15).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    const down = () => { touchingRef.current = true; smoothRef.current = false; };
    const up = () => { touchingRef.current = false; scheduleRest(); };
    el.addEventListener('touchstart', down, { passive: true });
    el.addEventListener('touchend', up, { passive: true });
    el.addEventListener('touchcancel', up, { passive: true });
    return () => {
      el.removeEventListener('touchstart', down);
      el.removeEventListener('touchend', up);
      el.removeEventListener('touchcancel', up);
      clearTimeout(restTimerRef.current);
      cancelAnimationFrame(frameRef.current);
    };
  }, [scheduleRest]);

  // Operator scroll (rule 19): asks for months when a side runs low; the list's own writes are ignored.
  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const own = ownTopRef.current;
    ownTopRef.current = null;
    if (own !== null && Math.abs(el.scrollTop - own) < 1) return;
    const current = rangeRef.current;
    if (!current) return;
    lastScrollRef.current = Date.now();
    scheduleRest();
    if (smoothRef.current) return;
    const reach = el.clientHeight * ASK_AHEAD_BOXES;
    while (downAskedRef.current - current.last < MAX_IN_FLIGHT && el.scrollHeight - el.scrollTop - el.clientHeight < reach) {
      downAskedRef.current += 1;
      ask(downAskedRef.current);
    }
    while (current.first - upAskedRef.current < MAX_IN_FLIGHT && el.scrollTop < reach) {
      upAskedRef.current -= 1;
      ask(upAskedRef.current);
    }
    cancelAnimationFrame(frameRef.current);
    frameRef.current = requestAnimationFrame(reportVisible);
  }, [ask, scheduleRest, reportVisible]);

  // « Aujourd'hui » (rule 21).
  const goToday = useCallback(() => {
    const el = scrollRef.current;
    const index = currentMonthIndex();
    const { year, month } = fromIndex(index);
    const block = el && el.querySelector(`[data-month-anchor="${year}-${month}"]`);
    if (!block) {
      begin(index);
      return;
    }
    const row = todaySelector ? el.querySelector(todaySelector) : null;
    const base = el.scrollTop - el.getBoundingClientRect().top;
    const top = row
      ? row.getBoundingClientRect().top + base - titleClearance(row.closest('[data-month-anchor]'))
      : block.getBoundingClientRect().top + base;
    const target = Math.max(0, top);
    if (prefersReducedMotion()) {
      write(target);
      return;
    }
    smoothRef.current = true;
    lastScrollRef.current = Date.now();
    scheduleRest();
    el.scrollTo({ top: target, behavior: 'smooth' });
  }, [begin, currentMonthIndex, todaySelector, write, scheduleRest]);

  const months = useMemo(() => {
    if (!range) return [];
    const out = [];
    for (let i = range.first; i <= range.last; i += 1) out.push(fromIndex(i));
    return out;
  }, [range]);

  return { months, opened: range !== null, scrollRef, tailRef, handleScroll, goToday };
}
