// specs/planning/calendar-property-parity.md rule 37 — the page refreshes when it comes back into view, at most once a minute.
import { renderHook } from '@testing-library/react';
import { vi } from 'vitest';
import useRefreshOnReturn from '../useRefreshOnReturn';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const comeBack = () => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  document.dispatchEvent(new Event('visibilitychange'));
};

test('a return within the minute does nothing; a return after it refreshes, then the minute starts again', () => {
  const refresh = vi.fn();
  renderHook(() => useRefreshOnReturn(refresh));
  vi.advanceTimersByTime(30000);
  window.dispatchEvent(new Event('focus'));
  comeBack();
  expect(refresh).not.toHaveBeenCalled();

  vi.advanceTimersByTime(31000);
  window.dispatchEvent(new Event('focus'));
  expect(refresh).toHaveBeenCalledTimes(1);
  comeBack();
  expect(refresh).toHaveBeenCalledTimes(1);

  vi.advanceTimersByTime(60000);
  comeBack();
  expect(refresh).toHaveBeenCalledTimes(2);
});

test('a hidden tab does not refresh, and unmounting removes the listeners', () => {
  const refresh = vi.fn();
  const { unmount } = renderHook(() => useRefreshOnReturn(refresh));
  vi.advanceTimersByTime(61000);
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  document.dispatchEvent(new Event('visibilitychange'));
  expect(refresh).not.toHaveBeenCalled();
  unmount();
  window.dispatchEvent(new Event('focus'));
  expect(refresh).not.toHaveBeenCalled();
});
