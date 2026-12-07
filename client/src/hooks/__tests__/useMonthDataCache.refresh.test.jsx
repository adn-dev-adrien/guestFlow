// specs/planning/calendar-property-parity.md rule 37 — refresh() refetches the loaded months, keeping the old data until the answer.
import { renderHook, act } from '@testing-library/react';
import { vi } from 'vitest';
import useMonthDataCache from '../useMonthDataCache';

function loader() {
  const calls = [];
  const loadMonth = vi.fn((year, month) => new Promise((resolve, reject) => { calls.push({ resolve, reject }); }));
  return { calls, loadMonth };
}

test('refresh refetches every loaded month, keeps the old data meanwhile, then swaps the new data in', async () => {
  const { calls, loadMonth } = loader();
  const { result } = renderHook(() => useMonthDataCache('all', loadMonth));
  act(() => { result.current.ensure(2026, 11); result.current.ensure(2026, 10); });
  await act(async () => { calls[0].resolve('dec-v1'); calls[1].resolve('nov-v1'); });

  act(() => result.current.refresh());
  expect(loadMonth).toHaveBeenCalledTimes(4);
  expect(result.current.entries['2026-11']).toEqual({ status: 'ready', data: 'dec-v1' });
  expect(result.current.entries['2026-10']).toEqual({ status: 'ready', data: 'nov-v1' });

  await act(async () => { calls[2].resolve('dec-v2'); calls[3].resolve('nov-v2'); });
  expect(result.current.entries['2026-11']).toEqual({ status: 'ready', data: 'dec-v2' });
  expect(result.current.entries['2026-10']).toEqual({ status: 'ready', data: 'nov-v2' });
});

test('a month still loading is left to its own request, and a failed refresh keeps the old data', async () => {
  const { calls, loadMonth } = loader();
  const { result } = renderHook(() => useMonthDataCache('all', loadMonth));
  act(() => { result.current.ensure(2026, 11); });
  act(() => result.current.refresh());
  expect(loadMonth).toHaveBeenCalledTimes(1);

  await act(async () => { calls[0].resolve('v1'); });
  act(() => result.current.refresh());
  await act(async () => { calls[1].reject(new Error('offline')); });
  expect(result.current.entries['2026-11']).toEqual({ status: 'ready', data: 'v1' });
});

test('an answer that comes back after a scope change is dropped', async () => {
  const { calls, loadMonth } = loader();
  const { result, rerender } = renderHook(({ scope }) => useMonthDataCache(scope, loadMonth), { initialProps: { scope: 'A' } });
  act(() => { result.current.ensure(2026, 11); });
  await act(async () => { calls[0].resolve('A-v1'); });
  act(() => result.current.refresh());
  rerender({ scope: 'B' });
  act(() => { result.current.ensure(2026, 11); });
  await act(async () => { calls[1].resolve('A-v2'); calls[2].resolve('B-v1'); });
  expect(result.current.entries['2026-11']).toEqual({ status: 'ready', data: 'B-v1' });
});

test('an aborted refresh never drops the answer of the refresh that replaced it', async () => {
  const calls = [];
  const loadMonth = vi.fn((year, month, signal) => new Promise((resolve, reject) => {
    calls.push({ resolve });
    signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
  }));
  const { result } = renderHook(() => useMonthDataCache('all', loadMonth));
  act(() => { result.current.ensure(2026, 11); });
  await act(async () => { calls[0].resolve('v1'); });

  act(() => result.current.refresh());
  await act(async () => { result.current.refresh(); });
  await act(async () => { calls[2].resolve('v3'); });
  expect(result.current.entries['2026-11']).toEqual({ status: 'ready', data: 'v3' });
});
