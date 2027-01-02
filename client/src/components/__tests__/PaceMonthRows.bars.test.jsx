import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { test, expect, vi } from 'vitest';
import PaceMonthRows from '../PaceMonthRows';
import { rowFixture } from './bookingPaceFixtures';

// specs/pricing/booking-pace-readability.md rule 6 — standing bars; a month over is flagged by the server and muted, with no écart.
const months = [
  rowFixture({ month: '2026-11', past: true, tick: 'nov.', deltaLabel: '', ariaLabel: 'Novembre 2026 : 3 nuits réservées', bar: { final: 40, current: 30, tick: 30 } }),
  rowFixture({ month: '2026-12', past: false, tick: 'déc.', ariaLabel: 'Décembre 2026 : 6 nuits réservées', bar: { final: 100, current: 50, tick: 40 } }),
];

test('the fill is the server height, grown from the bottom; a month over is flagged and carries no écart', () => {
  render(<PaceMonthRows months={months} selected={null} onSelectMonth={() => {}} />);
  const over = screen.getByRole('button', { name: 'Novembre 2026 : 3 nuits réservées' });
  expect(over).toHaveAttribute('data-past', 'true');
  expect(over).not.toHaveTextContent('▲');
  const open = screen.getByRole('button', { name: 'Décembre 2026 : 6 nuits réservées' });
  expect(open).toHaveAttribute('data-past', 'false');
  expect(open.querySelector('[data-testid="pace-bar-current"]')).toHaveStyle({ transform: 'scaleY(0.5)' });
});

test('the whole column is the button: click reports the month', async () => {
  const onSelectMonth = vi.fn();
  render(<PaceMonthRows months={months} selected="2026-12" onSelectMonth={onSelectMonth} />);
  expect(screen.getByRole('button', { name: /^Décembre/ })).toHaveAttribute('aria-expanded', 'true');
  await userEvent.click(screen.getByText('nov.'));
  expect(onSelectMonth).toHaveBeenCalledWith('2026-11');
});
