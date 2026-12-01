// specs/planning/cumulative-month-calendar.md rules 15-17 — only the finger moves what is on screen: a month
// below that lands under a held finger is appended without any write to the scroller's position; a month above
// waits for the finger to leave and the list to rest, then goes in with the former first block at the same pixel.
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { Harness, controlledLoader, flush, installLayout, uninstallLayout, operatorScroll, boxOf, writes } from './useSteadyMonthFeedFixtures';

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

describe('useSteadyMonthFeed — finger and rest (rules 15-17)', () => {
  let loader;
  let view;
  beforeEach(async () => {
    setup();
    loader = controlledLoader();
    view = render(<Harness loadMonth={loader.loadMonth} />);
    installLayout(view.getByTestId('host'));
    await flush();
    await loader.land('2026-6');
  });
  afterEach(() => { view.unmount(); teardown(); });

  it('rule 16 — a month below that lands under a held finger is appended and scrollTop is never written', async () => {
    const box = boxOf(view.getByTestId('host'));
    fireEvent.touchStart(box);
    const before = writes.length;
    const top = box.scrollTop;
    await loader.land('2026-7');
    expect(screen.getByTestId('m-2026-7')).toBeInTheDocument();
    expect(writes.length).toBe(before);
    expect(box.scrollTop).toBe(top);
  });

  it('rule 17 — a month above waits for touchend + rest, then goes in with the former first block at the same pixel', async () => {
    const box = boxOf(view.getByTestId('host'));
    const block = screen.getByTestId('m-2026-6').parentElement;
    fireEvent.touchStart(box);
    const topBefore = block.getBoundingClientRect().top;
    const before = writes.length;
    await loader.land('2026-5');
    await act(async () => { vi.advanceTimersByTime(500); });
    expect(screen.queryByTestId('m-2026-5')).toBeNull();
    expect(writes.length).toBe(before);

    fireEvent.touchEnd(box);
    expect(screen.queryByTestId('m-2026-5')).toBeNull();
    await act(async () => { vi.advanceTimersByTime(200); });
    expect(screen.getByTestId('m-2026-5')).toBeInTheDocument();
    expect(block.getBoundingClientRect().top).toBe(topBefore);
    // The list grew by the whole former month above: 5 rows, a title and the 16 px gap.
    expect(writes.length).toBe(before + 1);
  });

  it('rule 17 — operator scroll events keep a landed month above waiting until they stop', async () => {
    const box = boxOf(view.getByTestId('host'));
    await loader.land('2026-5');
    // Landed at rest: already in; ask the next one above through a scroll, then keep scrolling while it lands.
    expect(screen.getByTestId('m-2026-5')).toBeInTheDocument();
    operatorScroll(box, 10, (el) => fireEvent.scroll(el));
    await flush();
    expect(loader.asked).toContain('2026-4');
    await loader.land('2026-4');
    expect(screen.queryByTestId('m-2026-4')).toBeNull();
    await act(async () => { vi.advanceTimersByTime(300); });
    expect(screen.getByTestId('m-2026-4')).toBeInTheDocument();
  });
});
