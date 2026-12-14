// specs/accounting/finance-revenue-by-stay-night.md rules 8, 10, 11 — « Revenu par mois » in « Date de séjour » mode:
// the legend says « Nuits passées » / « Nuits à venir », the tooltip keeps « (dont … à venir) », and no caisse segment is drawn.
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

const month = (m, over = {}) => ({
  month: m, label: 'août 2026', short: m, initial: 'M', past: 8818, upcoming: 3120, revenue: 11938, previous: 10410, previousLabel: 'août 2025',
  inWindow: true, totalLabel: '11,9 k', labelOn: 'upcoming', internalCash: 0, ...over,
});
const MONTHS = [month('juin'), month('juil.')];
const format = (n) => `${n} €`;
const draw = (mode) => render(<ThemeProvider theme={theme}><MonthlyRevenueChart months={MONTHS} mode={mode} highlightWindow={false} previousYear="2025" formatAmount={format} /></ThemeProvider>);

test('rule 8 — the legend names the nights, past and to come, and last year', () => {
  draw('nights');
  expect(screen.getByText('Nuits passées')).toBeInTheDocument();
  expect(screen.getByText('Nuits à venir')).toBeInTheDocument();
  expect(screen.getByText('2025')).toBeInTheDocument();
  expect(screen.queryByText('Payé ou passé')).not.toBeInTheDocument();
});

test('the payment mode keeps its own words', () => {
  draw();
  expect(screen.getByText('Payé ou passé')).toBeInTheDocument();
  expect(screen.queryByText('Nuits passées')).not.toBeInTheDocument();
});

test('rule 11 — no caisse segment in nights mode', () => {
  const { container } = draw('nights');
  expect(screen.queryByText('Caisse interne (hors compta)')).not.toBeInTheDocument();
  expect(container.querySelector('#cash-hatch')).toBeNull();
});

test('rule 10 — the tooltip: « Août 2026 : 11 938 € (dont 3 120 € à venir) », then last year', () => {
  render(<MonthTooltip active payload={[{ payload: MONTHS[0] }]} formatAmount={format} />);
  expect(screen.getByText(/Août 2026 : 11938 €/).parentElement).toHaveTextContent('Août 2026 : 11938 € (dont 3120 € à venir)');
  expect(screen.getByText('Août 2025 : 10410 €')).toBeInTheDocument();
});
