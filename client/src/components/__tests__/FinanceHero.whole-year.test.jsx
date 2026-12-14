/**
 * FinanceHero — last year over the whole exercise (specs/accounting/finance-last-year-whole-exercise.md rules 4-5).
 * Recharts draws nothing in jsdom: the legend and the tooltip are rendered directly.
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';

import theme from '../../theme';
import FinanceHero, { CurveTooltip, withUpcoming } from '../FinanceHero';

const format = { amount: (v) => `${v} €`, percent: (v) => `${v * 100} %`, date: (d) => d };
const cumulative = [
  { day: '2026-10-01', x: 0, current: 0, upcoming: null, previous: 0 }, // date-literal-ok: a fixture payload
  { day: '2026-10-19', x: 18, current: 1200, upcoming: null, previous: 900 }, // date-literal-ok: a fixture payload
  { day: '2026-12-20', x: 80, current: null, upcoming: 1700, toCome: 500, previous: 1500 }, // date-literal-ok: a fixture payload
  { day: '2027-09-30', x: 364, current: null, upcoming: 1700, toCome: 500, previous: 3000 }, // date-literal-ok: a fixture payload
];
const hero = (o) => ({
  revenue: 1700, revenueHt: 1500, stays: 3, nights: 9, occupancy: 0.1, revenuePerNight: 150, directShare: 0.3,
  yoy: null, goal: null, cumulative, axis: [{ x: 0, label: 'oct.' }], curveCompact: false, ...o,
});
// date-literal-ok: a prop shown as « au <date> », compared with nothing
const renderHero = (h) => render(<ThemeProvider theme={theme}><FinanceHero hero={h} windowLabel="Exercice 2026-2027" asOf="2026-10-19" fiscalYearLabel="2026-2027" format={format} /></ThemeProvider>);

test('rule 5 — the legend names « À venir » when the booked stays go on after today, and the last-year line', () => {
  renderHero(hero());
  expect(screen.getByText('À venir')).toBeInTheDocument();
  expect(screen.getByText('Même période, an dernier')).toBeInTheDocument();
});

test('rule 4 — the last-year line is named on a partial window, without the upcoming legend when nothing is booked', () => {
  const partial = cumulative.map((p) => ({ ...p, upcoming: null, previous: p.x < 18 ? null : p.previous }));
  renderHero(hero({ cumulative: partial }));
  expect(screen.getByText('Même période, an dernier')).toBeInTheDocument();
  expect(screen.queryByText('À venir')).toBeNull();
});

test('no last year at all → no last-year legend and no explanatory sentence', () => {
  renderHero(hero({ cumulative: cumulative.map((p) => ({ ...p, previous: null })), yoy: { change: 0 } }));
  expect(screen.queryByText('Même période, an dernier')).toBeNull();
  expect(screen.queryByText(/Courbe de l'an dernier/)).toBeNull();
});

test('rule 5 — the dashed upcoming line starts at today\'s point and joins the solid curve', () => {
  const points = withUpcoming(cumulative);
  expect(points[1].upcomingLine).toBe(1200);
  expect(points[1].upcoming).toBeNull();
  expect(points[2].upcomingLine).toBe(1700);
  expect(points[2].toCome).toBe(500);
  expect(points[0].upcomingLine).toBeUndefined();
});

test('rule 5 — the tooltip of a point after today reads « dont X € à venir »', () => {
  const [, , after] = withUpcoming(cumulative);
  render(<CurveTooltip active payload={[{ payload: after }]} format={format} />);
  expect(screen.getByText('1700 € cette année (dont 500 € à venir)')).toBeInTheDocument();
  expect(screen.getByText('1500 € l\'an dernier')).toBeInTheDocument();
});

test('the tooltip of a point up to today is unchanged', () => {
  render(<CurveTooltip active payload={[{ payload: cumulative[1] }]} format={format} />);
  expect(screen.getByText('1200 € cette année')).toBeInTheDocument();
});
