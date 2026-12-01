// specs/planning/cumulative-month-calendar.md rules 18-19 — the opening asks only the current month first, places
// today's row before paint, then one month a side until 4 hidden rows each side (12 months a side at most); afterwards
// only the operator's scrolling asks, the list's own writes ask for nothing and a landing never asks.
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import {
  Harness, controlledLoader, flush, installLayout, uninstallLayout, operatorScroll, boxOf, writes, TITLE, ROW, TODAY_ROW,
} from './useSteadyMonthFeedFixtures';

// Force the phone breakpoint for this file.
vi.mock('@mui/material', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, useMediaQuery: () => true };
});

function setup() {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(new Date('2026-07-16T12:00:00'));
}
function teardown() { uninstallLayout(); vi.useRealTimers(); }

describe('useSteadyMonthFeed — opening and asking (rules 18-19)', () => {
  let view;
  afterEach(() => { view.unmount(); teardown(); });

  it('rule 18 — asks only the current month, draws a loading line, places today\'s row on landing, then one a side', async () => {
    setup();
    const loader = controlledLoader();
    view = render(<Harness loadMonth={loader.loadMonth} />);
    installLayout(view.getByTestId('host'));
    await flush();
    expect(loader.asked).toEqual(['2026-6']);
    expect(screen.getByText('Chargement…')).toBeInTheDocument();
    expect(screen.queryByTestId('m-2026-6')).toBeNull();

    await loader.land('2026-6');
    // Placed in the same commit: the today row sits right under the sticky title (title 50 + 4 px).
    const box = boxOf(view.getByTestId('host'));
    const todayRow = view.container.querySelector("[data-today='true']");
    expect(todayRow.getBoundingClientRect().top).toBe(TITLE + 4);
    expect(writes[0]).toBe(TODAY_ROW * ROW - 4);
    expect(box.scrollTop).toBe(writes[0]);
    expect(screen.getByText('Chargement des mois suivants…')).toBeInTheDocument();
    expect(loader.asked).toEqual(['2026-6', '2026-7', '2026-5']);

    await loader.land('2026-7');
    await loader.land('2026-5');
    // Below still lacks hidden rows: one more month, never two. Above, 5 rows now sit hidden: nothing more.
    expect(loader.asked.slice(3)).toEqual(['2026-8']);
  });

  it('rule 18 — stops at 12 months a side on an empty season', async () => {
    setup();
    const loader = { loadMonth: vi.fn(async () => ({ rows: 0 })) };
    view = render(<Harness loadMonth={loader.loadMonth} />);
    installLayout(view.getByTestId('host'));
    await flush(80);
    await act(async () => { vi.advanceTimersByTime(500); });
    await flush(80);
    const keys = loader.loadMonth.mock.calls.map(([y, m]) => y * 12 + m);
    const start = 2026 * 12 + 6;
    expect(Math.min(...keys)).toBe(start - 12);
    expect(Math.max(...keys)).toBe(start + 12);
    expect(new Set(keys).size).toBe(25);
  });

  it('rule 19 — the scroll event of the list\'s own write is ignored even within reach of an edge', async () => {
    setup();
    const loader = controlledLoader();
    view = render(<Harness loadMonth={loader.loadMonth} />);
    installLayout(view.getByTestId('host'));
    await flush();
    // Land everything the opening asks for, until it asks no more.
    const landed = new Set();
    for (let round = 0; round < 30; round += 1) {
      const next = loader.asked.find((k) => !landed.has(k));
      if (!next) break;
      landed.add(next);
      // eslint-disable-next-line no-await-in-loop
      await loader.land(next);
      // eslint-disable-next-line no-await-in-loop
      await act(async () => { vi.advanceTimersByTime(300); });
    }
    const box = boxOf(view.getByTestId('host'));
    // Precondition: the position the list wrote is within 1.5 box heights of the top, so an operator scroll
    // here WOULD ask for months above.
    expect(writes.length).toBeGreaterThan(0);
    expect(box.scrollTop).toBeLessThan(750);
    const before = loader.asked.length;
    fireEvent.scroll(box);
    await flush();
    expect(loader.asked).toHaveLength(before);
  });

  it('rule 19 — the list\'s own writes ask for nothing, a landing never asks again, only an operator scroll does', async () => {
    setup();
    const loader = controlledLoader();
    view = render(<Harness loadMonth={loader.loadMonth} rows={20} />);
    installLayout(view.getByTestId('host'));
    await flush();
    await loader.land('2026-6');
    // Today's row leaves 20 rows hidden below already: only the side above still lacks hidden rows.
    expect(loader.asked).toEqual(['2026-6', '2026-5']);
    await loader.land('2026-5');
    await act(async () => { vi.advanceTimersByTime(300); });
    // Now 4 rows or more are hidden on each side: the opening is over.
    expect(loader.asked).toEqual(['2026-6', '2026-5']);
    const box = boxOf(view.getByTestId('host'));
    // The scroll event of the compensation write (and of the placement) is the list's own: nothing asked.
    fireEvent.scroll(box);
    await flush();
    expect(loader.asked).toHaveLength(2);

    // The operator scrolls near the top: the two months above are asked, no more than two in flight.
    operatorScroll(box, 100, (el) => fireEvent.scroll(el));
    await flush();
    expect(loader.asked.slice(2)).toEqual(['2026-4', '2026-3']);
    operatorScroll(box, 90, (el) => fireEvent.scroll(el));
    await flush();
    expect(loader.asked).toHaveLength(4);

    // Landing them asks nothing by itself.
    await loader.land('2026-4');
    await loader.land('2026-3');
    await act(async () => { vi.advanceTimersByTime(300); });
    expect(loader.asked).toHaveLength(4);
  });
});
