// specs/planning/cumulative-month-calendar.md rule 16 — a month is drawn only once its data has landed (ready, or
// error with its retry): no empty block that fills under the operator's eyes.
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Harness, controlledLoader, flush, installLayout, uninstallLayout } from './useSteadyMonthFeedFixtures';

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

describe('useSteadyMonthFeed — only landed months are drawn (rule 16)', () => {
  let view;
  afterEach(() => { view.unmount(); teardown(); });

  it('draws ready and error months only, never a month still loading', async () => {
    setup();
    const loader = controlledLoader();
    view = render(<Harness loadMonth={loader.loadMonth} />);
    installLayout(view.getByTestId('host'));
    await flush();
    await loader.land('2026-6');
    expect(loader.asked).toContain('2026-7');
    expect(screen.queryByTestId('m-2026-7')).toBeNull();
    expect(screen.queryByRole('progressbar')).toBeNull();

    await loader.fail('2026-7');
    expect(screen.getByText("Ce mois n'a pas pu être chargé.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Réessayer' })).toBeInTheDocument();
    expect(screen.getByTestId('m-2026-6')).toBeInTheDocument();
  });
});
