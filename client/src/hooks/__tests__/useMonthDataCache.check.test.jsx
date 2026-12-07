// specs/planning/calendar-property-parity.md rule 37 — check() compares the stamps of the loaded months in one request
// and refetches only the months that changed, keeping the old data until the answer.
import { renderHook, act } from '@testing-library/react';
import { vi } from 'vitest';
import useMonthDataCache from '../useMonthDataCache';

function setup(scope = 'all') {
  const calls = [];
  const loadMonth = vi.fn((year, month, signal) => new Promise((resolve, reject) => {
    calls.push({ resolve, reject });
    signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
  }));
  let answer = {};
  const loadStamps = vi.fn(async () => answer);
  const hook = renderHook(({ s }) => useMonthDataCache(s, loadMonth, { loadStamps }), { initialProps: { s: scope } });
  return { calls, loadMonth, loadStamps, hook, setAnswer: (next) => { answer = next; } };
}

const load = async (t, months, data) => {
  act(() => months.forEach(([y, m]) => t.hook.result.current.ensure(y, m)));
  await act(async () => months.forEach((_, i) => t.calls[t.calls.length - months.length + i].resolve(data[i])));
};

test('check asks once for the loaded months and refetches only those whose stamp differs, keeping the old data meanwhile', async () => {
  const t = setup();
  await load(t, [[2026, 11], [2026, 10]], [{ stamp: 'a' }, { stamp: 'b' }]);
  t.setAnswer({ '2026-11': 'a', '2026-10': 'b2' });

  await act(async () => { await t.hook.result.current.check(); });
  expect(t.loadStamps).toHaveBeenCalledTimes(1);
  expect(t.loadStamps.mock.calls[0][0]).toEqual(expect.arrayContaining([{ year: 2026, month: 11 }, { year: 2026, month: 10 }]));
  expect(t.loadMonth).toHaveBeenCalledTimes(3);
  expect(t.hook.result.current.entries['2026-10']).toEqual({ status: 'ready', data: { stamp: 'b' } });

  await act(async () => { t.calls[2].resolve({ stamp: 'b2' }); });
  expect(t.hook.result.current.entries['2026-10']).toEqual({ status: 'ready', data: { stamp: 'b2' } });
  expect(t.hook.result.current.entries['2026-11']).toEqual({ status: 'ready', data: { stamp: 'a' } });
});

test('same stamps: nothing is refetched; months still loading or in error are not asked about', async () => {
  const t = setup();
  await load(t, [[2026, 11]], [{ stamp: 'a' }]);
  act(() => t.hook.result.current.ensure(2026, 10));
  t.setAnswer({ '2026-11': 'a' });
  await act(async () => { await t.hook.result.current.check(); });
  expect(t.loadStamps.mock.calls[0][0]).toEqual([{ year: 2026, month: 11 }]);
  expect(t.loadMonth).toHaveBeenCalledTimes(2);
});

test('nothing loaded, or no loadStamps: no request', async () => {
  const t = setup();
  await act(async () => { await t.hook.result.current.check(); });
  expect(t.loadStamps).not.toHaveBeenCalled();
  const bare = renderHook(() => useMonthDataCache('all', vi.fn(() => new Promise(() => {}))));
  await act(async () => { await bare.result.current.check(); });
});

test('a failed check says so (false) and, like a failed refetch, leaves the old data as it was', async () => {
  const t = setup();
  await load(t, [[2026, 11]], [{ stamp: 'a' }]);
  t.loadStamps.mockRejectedValueOnce(new Error('offline'));
  let outcome;
  await act(async () => { outcome = await t.hook.result.current.check(); });
  expect(outcome).toBe(false);
  expect(t.loadMonth).toHaveBeenCalledTimes(1);

  t.setAnswer({ '2026-11': 'z' });
  await act(async () => { outcome = await t.hook.result.current.check(); });
  expect(outcome).toBe(true);
  await act(async () => { t.calls[1].reject(new Error('offline')); });
  expect(t.hook.result.current.entries['2026-11']).toEqual({ status: 'ready', data: { stamp: 'a' } });
});

test('a stamp answer that comes back after a scope change is ignored', async () => {
  const t = setup('A');
  await load(t, [[2026, 11]], [{ stamp: 'a' }]);
  let release;
  t.loadStamps.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
  let pending;
  act(() => { pending = t.hook.result.current.check(); });
  t.hook.rerender({ s: 'B' });
  await act(async () => { release({ '2026-11': 'z' }); await pending; });
  expect(t.loadMonth).toHaveBeenCalledTimes(1);
});

test('an aborted refetch never drops the answer of the refetch that replaced it', async () => {
  const t = setup();
  await load(t, [[2026, 11]], [{ stamp: 'a' }]);
  t.setAnswer({ '2026-11': 'b' });
  await act(async () => { await t.hook.result.current.check(); });
  t.setAnswer({ '2026-11': 'c' });
  await act(async () => { await t.hook.result.current.check(); });
  await act(async () => { t.calls[2].resolve({ stamp: 'c' }); });
  expect(t.hook.result.current.entries['2026-11']).toEqual({ status: 'ready', data: { stamp: 'c' } });
});

test('stampOf reads the stamp a month carries when it is not data.stamp', async () => {
  const calls = [];
  const loadMonth = vi.fn(() => new Promise((resolve) => { calls.push(resolve); }));
  const loadStamps = vi.fn(async () => ({ '2026-11': 'a' }));
  const { result } = renderHook(() => useMonthDataCache('all', loadMonth, { loadStamps, stampOf: (d) => d.meta.s }));
  act(() => result.current.ensure(2026, 11));
  await act(async () => { calls[0]({ meta: { s: 'a' } }); });
  await act(async () => { await result.current.check(); });
  expect(loadMonth).toHaveBeenCalledTimes(1);
});
