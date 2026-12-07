// specs/planning/calendar-property-parity.md rule 37 — the page checks when it comes back into view, at most once per interval.
import { renderHook } from '@testing-library/react';
import { vi } from 'vitest';
import useCheckOnReturn from '../useCheckOnReturn';

const HOUR = 60 * 60 * 1000;
const INTERVAL = 12 * HOUR;

beforeEach(() => { vi.useFakeTimers(); setVisibility('visible'); });
afterEach(() => { vi.useRealTimers(); });

function setVisibility(state) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
}
const visible = () => document.dispatchEvent(new Event('visibilitychange'));
const focus = () => window.dispatchEvent(new Event('focus'));
const pageshow = () => window.dispatchEvent(new Event('pageshow'));

test('a return within the interval does nothing; the first return after it checks, then the interval starts again', async () => {
  const check = vi.fn();
  renderHook(() => useCheckOnReturn(check, INTERVAL));
  vi.advanceTimersByTime(INTERVAL - HOUR);
  visible(); focus(); pageshow();
  expect(check).not.toHaveBeenCalled();

  vi.advanceTimersByTime(HOUR);
  focus();
  expect(check).toHaveBeenCalledTimes(1);
  visible(); pageshow();
  await vi.advanceTimersByTimeAsync(0);
  visible(); pageshow();
  expect(check).toHaveBeenCalledTimes(1);

  vi.advanceTimersByTime(INTERVAL);
  pageshow();
  expect(check).toHaveBeenCalledTimes(2);
});

test('visibilitychange, focus and pageshow each trigger a check once the interval has passed', async () => {
  const check = vi.fn();
  renderHook(() => useCheckOnReturn(check, INTERVAL));
  for (const event of [visible, focus, pageshow]) {
    vi.advanceTimersByTime(INTERVAL);
    event();
    await vi.advanceTimersByTimeAsync(0);
  }
  expect(check).toHaveBeenCalledTimes(3);
});

test('nothing runs while the page is hidden, and unmounting removes the listeners', () => {
  const check = vi.fn();
  const { unmount } = renderHook(() => useCheckOnReturn(check, INTERVAL));
  vi.advanceTimersByTime(INTERVAL);
  setVisibility('hidden');
  visible(); focus(); pageshow();
  expect(check).not.toHaveBeenCalled();
  setVisibility('visible');
  unmount();
  focus(); visible(); pageshow();
  expect(check).not.toHaveBeenCalled();
});

test('the latest callback is the one called', () => {
  const first = vi.fn();
  const second = vi.fn();
  const { rerender } = renderHook(({ cb }) => useCheckOnReturn(cb, INTERVAL), { initialProps: { cb: first } });
  rerender({ cb: second });
  vi.advanceTimersByTime(INTERVAL);
  focus();
  expect(first).not.toHaveBeenCalled();
  expect(second).toHaveBeenCalledTimes(1);
});

test('a failed check leaves the window open: the next return tries again, and a success closes it', async () => {
  const check = vi.fn().mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(true);
  renderHook(() => useCheckOnReturn(check, INTERVAL));
  vi.advanceTimersByTime(INTERVAL);
  focus();
  await vi.advanceTimersByTimeAsync(0);
  visible();
  await vi.advanceTimersByTimeAsync(0);
  pageshow();
  await vi.advanceTimersByTimeAsync(0);
  expect(check).toHaveBeenCalledTimes(3);
  focus();
  await vi.advanceTimersByTimeAsync(0);
  expect(check).toHaveBeenCalledTimes(3);
});
