// Shared fixtures of the useSteadyMonthFeed suites (specs/planning/cumulative-month-calendar.md rules 15-21):
// a fake layout (jsdom has none), a phone harness around InfiniteMonthScroller and a loader the tests settle by hand.
import React from 'react';
import { vi } from 'vitest';
import { act } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../theme';
import InfiniteMonthScroller from '../../components/InfiniteMonthScroller';
import useMonthDataCache from '../useMonthDataCache';

export const VIEWPORT = 500;
export const TITLE = 50;
export const ROW = 60;
// date-literal-ok: every suite pins the clock to this day (vi.setSystemTime) before rendering.
export const TODAY = '2026-07-16';
// The row of today's month that carries data-today (0-based).
export const TODAY_ROW = 2;

const scrollTops = new WeakMap();
export const writes = [];
let silent = false;
const originalRect = Element.prototype.getBoundingClientRect;
const scrollTopDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
const clientHeightDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'clientHeight');
const scrollHeightDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight');

export function boxOf(host) {
  const root = host.firstElementChild;
  return root ? root.lastElementChild : null;
}

function layout(box) {
  const tops = new Map();
  let y = 0;
  box.querySelectorAll('[data-month-anchor]').forEach((block) => {
    tops.set(block, { y, h: TITLE });
    const rows = block.querySelectorAll('[data-agenda-row]');
    rows.forEach((row, i) => tops.set(row, { y: y + TITLE + i * ROW, h: ROW }));
    y += TITLE + rows.length * ROW + 16;
  });
  const tail = box.lastElementChild;
  return { tops, height: y + (tail && /suivants/.test(tail.textContent) ? VIEWPORT : 0) };
}

let host = null;
export function installLayout(hostEl) {
  host = hostEl;
  writes.length = 0;
  silent = false;
  Object.defineProperty(Element.prototype, 'scrollTop', {
    configurable: true,
    get() { return scrollTops.get(this) || 0; },
    set(v) {
      if (!silent) writes.push(v);
      scrollTops.set(this, Math.max(0, v));
    },
  });
  Object.defineProperty(Element.prototype, 'clientHeight', { configurable: true, get() { return this === boxOf(host) ? VIEWPORT : 0; } });
  Object.defineProperty(Element.prototype, 'scrollHeight', { configurable: true, get() { return this === boxOf(host) ? layout(this).height : 0; } });
  Element.prototype.getBoundingClientRect = function rect() {
    const box = boxOf(host);
    if (!box) return originalRect.call(this);
    if (this === box) return { top: 0, bottom: VIEWPORT, left: 0, right: 300, height: VIEWPORT, width: 300 };
    const { tops } = layout(box);
    const block = this.closest && this.closest('[data-month-anchor]');
    let info = tops.get(this);
    if (!info && block && this === block.firstElementChild) info = { y: tops.get(block).y, h: TITLE };
    if (!info) return { top: 0, bottom: 0, left: 0, right: 0, height: 0, width: 0 };
    const top = info.y - (scrollTops.get(box) || 0);
    return { top, bottom: top + info.h, left: 0, right: 300, height: info.h, width: 300 };
  };
}

export function uninstallLayout() {
  Element.prototype.getBoundingClientRect = originalRect;
  [['scrollTop', scrollTopDescriptor], ['clientHeight', clientHeightDescriptor], ['scrollHeight', scrollHeightDescriptor]].forEach(([name, d]) => {
    if (d) Object.defineProperty(Element.prototype, name, d); else delete Element.prototype[name];
  });
}

// The operator's scroll (the finger): moves the position without going through the list's writes.
export function operatorScroll(box, top, fire) {
  silent = true;
  box.scrollTop = top;
  silent = false;
  fire(box);
}

export function currentTop(el) { return el.getBoundingClientRect().top; }

export function Harness({ loadMonth, scope = 'all', rows = 5 }) {
  const cache = useMonthDataCache(scope, loadMonth);
  return (
    <ThemeProvider theme={theme}>
      <div data-testid="host">
        <InfiniteMonthScroller
          cache={cache}
          today={TODAY}
          todaySelector="[data-today='true']"
          renderMonth={({ year, month, data }) => {
            const count = data ? (data.rows ?? rows) : 0;
            return (
              <div data-testid={`m-${year}-${month}`}>
                {Array.from({ length: count }, (_, i) => (
                  <div key={i} data-agenda-row="true" data-today={year === 2026 && month === 6 && i === TODAY_ROW ? 'true' : undefined}>row</div>
                ))}
              </div>
            );
          }}
        />
      </div>
    </ThemeProvider>
  );
}

// A loader settled by hand: `land('2026-7')` resolves it, `fail('2026-7')` rejects it.
export function controlledLoader() {
  const pending = new Map();
  const asked = [];
  const loadMonth = vi.fn((year, month) => new Promise((resolve, reject) => {
    const key = `${year}-${month}`;
    asked.push(key);
    pending.set(key, { resolve, reject });
  }));
  return {
    loadMonth,
    asked,
    async land(key, data = {}) { const p = pending.get(key); pending.delete(key); await act(async () => { p.resolve(data); }); },
    async fail(key) { const p = pending.get(key); pending.delete(key); await act(async () => { p.reject(new Error('boom')); }); },
  };
}

export async function flush(times = 1) {
  for (let i = 0; i < times; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await act(async () => { await Promise.resolve(); });
  }
}
