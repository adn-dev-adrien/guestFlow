// specs/accounting/finance-ht-collection-and-last-year-line.md rules 1-5 — « Revenu par mois »: last year is a thin dashed line with a hollow dot per
// comparable month drawn over the columns, the sand column is gone, a month without a previous value is a gap, and the legend carries a dashed swatch.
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
import MonthlyRevenueChart from '../MonthlyRevenueChart';
import { chart } from '../../utils/chartColors';

const month = (m, over = {}) => ({
  month: m, label: `${m} 2026`, short: m, initial: 'M', past: 100, upcoming: 0, revenue: 100, previous: null, previousLabel: `${m} 2025`,
  inWindow: true, totalLabel: '', labelOn: null, internalCash: 0, ...over,
});
const draw = (months) => render(
  <ThemeProvider theme={theme}><MonthlyRevenueChart months={months} highlightWindow={false} previousYear="2025" formatAmount={(n) => `${n} €`} /></ThemeProvider>,
);
const line = (container) => container.querySelector('.recharts-line');

test('rules 1, 2 — last year is one dashed line in the edge colour over the columns, and no sand column is drawn', () => {
  const { container } = draw([month('janv.', { previous: 80 }), month('févr.', { previous: 120 }), month('mars', { previous: 90 })]);
  const curve = line(container).querySelector('path.recharts-line-curve');
  expect(curve.getAttribute('stroke')).toBe(chart.lastYearEdge);
  expect(curve.getAttribute('stroke-dasharray')).toBe('4 3');
  expect(curve.getAttribute('stroke-width')).toBe('1.5');
  expect(container.querySelectorAll(`[fill="${chart.lastYear}"]`).length).toBe(0);
  // Drawn after the bars: the line comes later in the document than the last column.
  const layers = Array.from(container.querySelectorAll('.recharts-bar, .recharts-line'));
  expect(layers[layers.length - 1].classList.contains('recharts-line')).toBe(true);
});

test('rules 1, 3 — one hollow dot per comparable month; a month without a previous value is a gap, not a zero', () => {
  const { container } = draw([month('janv.', { previous: 80 }), month('févr.', { previous: null }), month('mars', { previous: 90 })]);
  const dots = container.querySelectorAll('.recharts-line-dot');
  expect(dots.length).toBe(2);
  expect(dots[0].getAttribute('fill')).toBe('#fff');
  expect(dots[0].getAttribute('stroke')).toBe(chart.lastYearEdge);
  // The gap splits the curve in two sub-paths instead of interpolating across it.
  expect((line(container).querySelector('path.recharts-line-curve').getAttribute('d').match(/M/g) || []).length).toBe(2);
});

test('rule 5 — the legend labels last year with a dashed swatch, no sand swatch', () => {
  draw([month('janv.', { previous: 80 })]);
  const label = screen.getByText('2025');
  expect(getComputedStyle(label.firstChild).borderTopStyle).toBe('dashed');
  expect(getComputedStyle(label.firstChild).backgroundColor).not.toBe('rgb(217, 207, 186)');
});

test('rule 4 — no comparable month: no line, no legend entry, the notice stays', () => {
  const { container } = draw([month('janv.'), month('févr.')]);
  expect(line(container)).toBeNull();
  expect(screen.queryByText('2025')).not.toBeInTheDocument();
  expect(screen.getByText("Pas encore d'an dernier à comparer.")).toBeInTheDocument();
});
