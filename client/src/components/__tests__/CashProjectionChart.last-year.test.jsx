// specs/planning/mobile-dashboard-exercise-cash.md rules 21-22 — last year's line and its sentence under the cursor's answer.
import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../theme';
import CashProjectionChart from '../CashProjectionChart';
import { CASH_PROJECTION } from '../../pages/__tests__/financePageFixtures';

// Last year received 14 329 by the end: 2 000 by 10 June, change known up to today (15 June) only.
const LAST_YEAR = [[2000, 50], [2000, 50], [2500, 20], [9000, null], [14329, null]];
const WITH_LAST_YEAR = {
  ...CASH_PROJECTION,
  months: CASH_PROJECTION.months.map((m, i) => ({ ...m, previous: [2500, 11829][i] })),
  daily: CASH_PROJECTION.daily.map((d, i) => ({ ...d, previous: LAST_YEAR[i][0], previousChange: LAST_YEAR[i][1] })),
};

const renderChart = (projection = WITH_LAST_YEAR) => render(
  <ThemeProvider theme={theme}><CashProjectionChart projection={projection} formatAmount={(n) => `${n} €`} previousYear="2025" /></ThemeProvider>,
);
const answer = () => screen.getByTestId('cash-answer');
// date-literal-ok: a server payload the component renders as given; nothing compares it with today
const pickDate = (value) => fireEvent.change(screen.getByLabelText('Date'), { target: { value } });

test('the line, its name and its legend entry are drawn, and the table gains its column', () => {
  renderChart();
  const line = screen.getByTestId('cash-last-year');
  expect(line.querySelector('path').getAttribute('d')).not.toMatch(/L/);
  expect(within(line).getByText('2025')).toBeInTheDocument();
  expect(screen.getByText('2025, encaissé cumulé')).toBeInTheDocument();
  const table = screen.getByRole('table', { name: 'Trésorerie par mois' });
  expect(within(table).getByText('Un an plus tôt')).toBeInTheDocument();
  expect(within(table).getByText('juin 2026').closest('tr')).toHaveTextContent('2500 €');
});

test('at the end of the exercise: last year\'s final amount, no change', () => {
  renderChart();
  expect(answer()).toHaveTextContent("L'an dernier, au final : 14329 €");
  expect(answer()).not.toHaveTextContent('%');
});

test('up to today the change follows the amount, after today the amount stands alone', () => {
  renderChart();
  pickDate('2026-06-12'); // date-literal-ok
  expect(answer()).toHaveTextContent("L'an dernier à la même date : 2000 €");
  expect(answer()).toHaveTextContent('↑ +50,0 %');
  expect(answer()).not.toHaveTextContent('N-1');
  pickDate('2026-07-10'); // date-literal-ok
  expect(answer()).toHaveTextContent("L'an dernier à la même date : 9000 €");
  expect(answer()).not.toHaveTextContent('%');
});

test('the axis is the tightest round maximum covering last year too', () => {
  renderChart();
  expect(screen.getByText('16 k€')).toBeInTheDocument();
  expect(screen.queryByText('40 k€')).toBeNull();
});

test('without last year: no line, no legend entry, no sentence, no column', () => {
  renderChart(CASH_PROJECTION);
  expect(screen.queryByTestId('cash-last-year')).toBeNull();
  expect(screen.queryByText(/encaissé cumulé$|Un an plus tôt/)).toBeNull();
  expect(answer()).not.toHaveTextContent("L'an dernier");
});
