// specs/planning/mobile-dashboard-exercise-cash.md rules 21-22 — last year's line and its sentence under the cursor's answer.
import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { vi } from 'vitest';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../theme';
import CashProjectionChart from '../CashProjectionChart';
import { CASH_PROJECTION } from '../../pages/__tests__/financePageFixtures';

// Last year received 14 200 by the end: 2 000 by 10 June, change known up to today (15 June) only.
const LAST_YEAR = [[2000, 50], [2000, 50], [2500, 20], [9000, null], [14200, null]];
const WITH_LAST_YEAR = {
  ...CASH_PROJECTION,
  months: CASH_PROJECTION.months.map((m, i) => ({ ...m, previous: [2500, 11700][i] })),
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
  expect(answer()).toHaveTextContent("L'an dernier, au final : 14200 €");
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

test('a year known from a later month says so', () => {
  const daily = WITH_LAST_YEAR.daily.map((d) => ({ ...d, compared: d.previousChange == null ? null : 2400 }));
  renderChart({ ...WITH_LAST_YEAR, daily, previousSince: 'juin 2025' });
  expect(answer()).toHaveTextContent("L'an dernier, au final (depuis juin 2025) : 14200 €");
  expect(answer()).not.toHaveTextContent('sur les mêmes mois');
  pickDate('2026-06-15'); // date-literal-ok
  expect(answer()).toHaveTextContent(/depuis juin 2025\) : 2500 € ↑ \+20,0 % 2400 € cette année sur les mêmes mois/);
});

test('the year\'s name leaves its place above the line when this year\'s line ends just over it', () => {
  const nameY = (end) => {
    const daily = WITH_LAST_YEAR.daily.map((d, i, all) => (i === all.length - 1 ? { ...d, cumulative: end, dashed: end } : d));
    const { unmount } = renderChart({ ...WITH_LAST_YEAR, daily });
    const value = Number(within(screen.getByTestId('cash-last-year')).getByText('2025').getAttribute('y'));
    unmount();
    return value;
  };
  expect(nameY(14900) - nameY(3600)).toBe(17);
});

test('on a phone the months are named from the window\'s first one', () => {
  const months = ['janv.', 'févr.', 'mars', 'avr.'].map((label, i) => ({ ...CASH_PROJECTION.months[0], key: `m${i}`, label, x: i * 15, inWindow: i === 1 }));
  vi.stubGlobal('ResizeObserver', class {
    constructor(onSize) { this.onSize = onSize; }

    observe() { this.onSize([{ contentRect: { width: 358 } }]); }

    disconnect() { this.onSize = null; }
  });
  renderChart({ ...CASH_PROJECTION, months });
  vi.unstubAllGlobals();
  expect(screen.getByText('févr.')).toHaveAttribute('opacity', '1');
  expect(screen.queryByText('janv.')).toBeNull();
});

test('without last year: no line, no legend entry, no sentence, no column', () => {
  renderChart(CASH_PROJECTION);
  expect(screen.queryByTestId('cash-last-year')).toBeNull();
  expect(screen.queryByText(/encaissé cumulé$|Un an plus tôt/)).toBeNull();
  expect(answer()).not.toHaveTextContent("L'an dernier");
});
