// specs/accounting/finance-internal-cash-and-plugin-activity.md rule 7 — « Revenu par mois »: each month keeps ONE plain bar for its revenue, and the month's caisse interne is
// stacked on top as a hatched honey segment with its own legend entry « Caisse interne (hors compta) » and its tooltip line; nothing changes while no month has any caisse.
import React from 'react';
import { vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';

vi.mock('recharts', async () => {
  const actual = await vi.importActual('recharts');
  const React = await import('react');
  return { ...actual, ResponsiveContainer: ({ children }) => React.cloneElement(children, { width: 600, height: 240 }) };
});

import theme from '../../theme';
import MonthlyRevenueChart, { MonthTooltip } from '../MonthlyRevenueChart';
import { chart } from '../../utils/chartColors';

const month = (m, over = {}) => ({
  month: m, label: `${m} 2026`, short: m, initial: 'M', past: 100, upcoming: 0, revenue: 100, previous: null, previousLabel: `${m} 2025`,
  inWindow: true, totalLabel: '', labelOn: null, internalCash: 0, ...over,
});
const MONTHS = [month('juin', { internalCash: 85, totalLabel: '100', labelOn: 'cash' }), month('juil.'), month('août', { internalCash: -20 })];
const format = (n) => `${n} €`;
const draw = (months) => render(<ThemeProvider theme={theme}><MonthlyRevenueChart months={months} highlightWindow={false} previousYear="2025" formatAmount={format} /></ThemeProvider>);

test('rule 7 — a month with some caisse carries the hatched segment on top of its bar; a month without carries none', () => {
  const { container } = draw(MONTHS);
  const segments = container.querySelectorAll('.recharts-bar-rectangle path[fill="url(#cash-hatch)"], .recharts-bar-rectangle rect[fill="url(#cash-hatch)"]');
  expect(segments.length).toBe(1);
  expect(container.querySelector('#cash-hatch')).not.toBeNull();
  expect(container.querySelector('#cash-hatch line').getAttribute('stroke')).toBe(chart.cash.stroke);
});

test('rule 7 — the legend names the caisse, hors compta; it is absent while no month has any', () => {
  draw(MONTHS);
  expect(screen.getByText('Caisse interne (hors compta)')).toBeInTheDocument();
});

test('rule 7 — no caisse in any month: the chart is the one it was', () => {
  const { container } = draw(MONTHS.map((m) => ({ ...m, internalCash: 0 })));
  expect(screen.queryByText('Caisse interne (hors compta)')).not.toBeInTheDocument();
  expect(container.querySelector('#cash-hatch')).toBeNull();
});

test('rule 7 — the tooltip adds « Caisse interne : 85 € » to the month, a negative month included', () => {
  const { rerender } = render(<MonthTooltip active payload={[{ payload: MONTHS[0] }]} formatAmount={format} />);
  expect(screen.getByText('Caisse interne : 85 €')).toBeInTheDocument();
  rerender(<MonthTooltip active payload={[{ payload: MONTHS[2] }]} formatAmount={format} />);
  expect(screen.getByText('Caisse interne : -20 €')).toBeInTheDocument();
  rerender(<MonthTooltip active payload={[{ payload: MONTHS[1] }]} formatAmount={format} />);
  expect(screen.queryByText(/Caisse interne/)).not.toBeInTheDocument();
});
