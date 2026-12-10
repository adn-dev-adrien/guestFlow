// specs/planning/dashboard-planning-scroll.md rule 18 (implementation note, 2026-12-10) — « Aujourd'hui » lands on
// its item whatever windows are added or released while the scroll runs: a long way is pinned instead of scrolled
// smoothly, a short one is corrected until the item has stayed in place for one settle period.
import React, { useState } from 'react';
import { render, act } from '@testing-library/react';
import { vi } from 'vitest';
import useInfiniteEdgeScroll from '../useInfiniteEdgeScroll';

const ITEM = 100;
let scrollY;
let controls;

function Harness({ initial }) {
  const [keys, setKeys] = useState(initial);
  const [version, setVersion] = useState(0);
  const api = useInfiniteEdgeScroll({ enabled: false, version });
  controls = {
    ...api,
    set: (next) => { setKeys(next); setVersion((v) => v + 1); },
  };
  return <div>{keys.map((k) => <div key={k} data-scroll-anchor={k}>{k}</div>)}</div>;
}

const topOf = (key) => document.querySelector(`[data-scroll-anchor="${key}"]`).getBoundingClientRect().top;
const keys = (from, to) => Array.from({ length: to - from }, (_, i) => `k${from + i}`);

beforeEach(() => {
  vi.useFakeTimers();
  vi.restoreAllMocks();
  scrollY = 0;
  window.scrollTo = vi.fn(({ top, behavior }) => { if (behavior !== 'smooth') scrollY = top; });
  Object.defineProperty(window, 'scrollY', { configurable: true, get: () => scrollY });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function rect() {
    if (!this.hasAttribute('data-scroll-anchor')) return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 };
    const top = Array.from(this.parentElement.children).indexOf(this) * ITEM - scrollY;
    return { top, bottom: top + ITEM, left: 0, right: 0, width: 0, height: ITEM };
  });
});
afterEach(() => vi.useRealTimers());

test('rule 18 — a long distance is pinned at once, not scrolled smoothly', () => {
  scrollY = 20000;
  render(<Harness initial={keys(0, 300)} />);
  act(() => { controls.scrollToAnchor('k5', { behavior: 'smooth' }); });
  expect(window.scrollTo).not.toHaveBeenCalledWith(expect.objectContaining({ behavior: 'smooth' }));
  expect(topOf('k5')).toBe(0);
});

test('rule 18 — a short distance is corrected until a window added during the scroll has settled', () => {
  scrollY = 600;
  render(<Harness initial={keys(0, 300)} />);
  act(() => { controls.scrollToAnchor('k3', { behavior: 'smooth' }); });
  expect(window.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'smooth' }));
  scrollY = 300; // the smooth scroll arrived
  // It rests off target after a window was prepended (shifts k3 down by 3 items)...
  act(() => { controls.set([...keys(300, 303), ...keys(0, 300)]); });
  expect(topOf('k3')).toBe(300);
  act(() => { vi.advanceTimersByTime(160); });
  expect(topOf('k3')).toBe(0);
  // ...and another one lands after the first correction: the item is put back again.
  act(() => { controls.set([...keys(303, 305), ...keys(300, 303), ...keys(0, 300)]); });
  act(() => { vi.advanceTimersByTime(160); });
  expect(topOf('k3')).toBe(0);
});

test('rule 18 — a short distance is corrected when a window is released during the scroll', () => {
  scrollY = 500;
  render(<Harness initial={keys(0, 300)} />);
  act(() => { controls.scrollToAnchor('k5', { behavior: 'smooth' }); });
  expect(window.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'smooth' }));
  // the smooth scroll rests at 500...
  act(() => { controls.set(keys(2, 300)); }); // ...while a window above is released (k5 moves up by 2 items)
  expect(topOf('k5')).toBe(-ITEM * 2);
  act(() => { vi.advanceTimersByTime(160); });
  expect(topOf('k5')).toBe(0);
  // ...and another one is released after the first correction: the item is put back again (the old hook made its only correction once).
  act(() => { controls.set(keys(4, 300)); });
  expect(topOf('k5')).toBe(-ITEM * 2);
  act(() => { vi.advanceTimersByTime(160); });
  expect(topOf('k5')).toBe(0);
});
