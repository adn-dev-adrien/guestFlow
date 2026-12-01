// specs/planning/cumulative-month-calendar.md rule 21 — « Aujourd'hui » scrolls to today's row when its month is
// drawn; a change of scope restarts the opening (nothing but the loading line until the month lands again).
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import {
  Harness, controlledLoader, flush, installLayout, uninstallLayout, operatorScroll, boxOf, ROW, TODAY_ROW,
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


describe('useSteadyMonthFeed — Aujourd\'hui and scope change (rule 21)', () => {
  let view;
  afterEach(() => { delete Element.prototype.scrollTo; view.unmount(); teardown(); });

  it('scrolls smoothly to today\'s row when its month is drawn', async () => {
    setup();
    Element.prototype.scrollTo = vi.fn();
    const loader = controlledLoader();
    view = render(<Harness loadMonth={loader.loadMonth} />);
    installLayout(view.getByTestId('host'));
    await flush();
    await loader.land('2026-6');
    const box = boxOf(view.getByTestId('host'));
    operatorScroll(box, 300, () => {});
    act(() => { screen.getByRole('button', { name: "Aujourd'hui" }).click(); });
    expect(Element.prototype.scrollTo).toHaveBeenCalledWith({ top: TODAY_ROW * ROW - 4, behavior: 'smooth' });
  });

  it('the smooth scroll of « Aujourd\'hui » is the list\'s own move: its scroll events ask for no month until it rests', async () => {
    setup();
    Element.prototype.scrollTo = vi.fn();
    const loader = controlledLoader();
    view = render(<Harness loadMonth={loader.loadMonth} />);
    installLayout(view.getByTestId('host'));
    await flush();
    await loader.land('2026-6');
    await act(async () => { vi.advanceTimersByTime(300); });
    const box = boxOf(view.getByTestId('host'));
    operatorScroll(box, 300, () => {});
    act(() => { screen.getByRole('button', { name: "Aujourd'hui" }).click(); });
    const before = loader.asked.length;
    // The animation passes near the top: these events would ask for months above if they were the operator's.
    operatorScroll(box, 10, (el) => el.dispatchEvent(new Event('scroll')));
    await flush();
    expect(loader.asked).toHaveLength(before);
    // Once it has rested, an operator scroll near the top asks again.
    await act(async () => { vi.advanceTimersByTime(300); });
    operatorScroll(box, 5, (el) => el.dispatchEvent(new Event('scroll')));
    await flush();
    expect(loader.asked.length).toBeGreaterThan(before);
  });

  it('a change of scope reopens: loading line, the month in view asked first', async () => {
    setup();
    const loader = controlledLoader();
    view = render(<Harness loadMonth={loader.loadMonth} scope="a" />);
    installLayout(view.getByTestId('host'));
    await flush();
    await loader.land('2026-6');
    expect(screen.getByTestId('m-2026-6')).toBeInTheDocument();
    view.rerender(<Harness loadMonth={loader.loadMonth} scope="b" />);
    await flush();
    expect(screen.queryByTestId('m-2026-6')).toBeNull();
    expect(screen.getByText('Chargement…')).toBeInTheDocument();
    expect(loader.asked.filter((k) => k === '2026-6')).toHaveLength(2);
    await loader.land('2026-6');
    expect(screen.getByTestId('m-2026-6')).toBeInTheDocument();
  });
});
