// specs/accounting/finance-ht-collection-and-last-year-line.md rules 6, 7, 10, 11, 13 — the HT collection band under the big figure: CA HT, encaissé HT and
// reste à encaisser HT as the server wrote them, « HT » dropped without VAT, an empty window at zero, the band on a plugin card too, and the old
// « € HT · » mention gone.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../theme';
import FinanceHero from '../FinanceHero';

const HERO = {
  revenue: 30655, revenueHt: 27868, stays: 54, nights: 184, occupancy: 0.32, revenuePerNight: 167, directShare: 0.52,
  revPar: 53, openNights: 579, occupiedNights: 184, yoy: null, goal: null,
  htCollection: { total: 27868, collected: 25980, remaining: 1888, ratio: 0.9323 },
  // date-literal-ok: the hero's curve points as the server sends them; the component only draws them, nothing reads today
  cumulative: [{ day: '2026-01-01', x: 0, current: 0, previous: null }, { day: '2026-12-31', x: 364, current: 30655, previous: null }],
  axis: [{ x: 0, label: 'janv.' }], curveCompact: false,
};
const FORMAT = { amount: (n) => `${n} €`, percent: (x) => `${Math.round(x * 100)} %`, date: (d) => d };

const renderHero = (hero = HERO, props = {}) => render(
  <ThemeProvider theme={theme}>
    <FinanceHero hero={hero} windowLabel="Exercice 2026" fiscalYearLabel="2026" format={FORMAT} showHt {...props} />
  </ThemeProvider>,
);

test('rule 6 — three amounts with their captions', () => {
  renderHero();
  const band = screen.getByTestId('ht-collection-band');
  expect(band).toHaveTextContent('27868 €');
  expect(band).toHaveTextContent('CA HT');
  expect(band).not.toHaveTextContent('des séjours');
  expect(band).toHaveTextContent('25980 €');
  expect(band).toHaveTextContent('encaissé HT');
  expect(band).toHaveTextContent('1888 €');
  expect(band).toHaveTextContent('reste à encaisser HT');
  expect(screen.getByRole('img', { name: '93 % encaissé' })).toBeInTheDocument();
});

test('rule 6 — the « € HT · » mention is gone from the line under the figure', () => {
  renderHero();
  expect(screen.getByText(/^net de commissions · 54 séjours$/)).toBeInTheDocument();
  expect(screen.queryByText(/27868 € HT/)).not.toBeInTheDocument();
});

test('rule 7 — the window is named once, by the card title, never again in the band', () => {
  renderHero(HERO, { windowLabel: 'septembre 2026' });
  expect(screen.getByTestId('ht-collection-band')).not.toHaveTextContent('septembre 2026');
});

test('rule 10 — without VAT (showHt false) the band stays and its labels drop « HT »', () => {
  renderHero(HERO, { showHt: false });
  const band = screen.getByTestId('ht-collection-band');
  expect(band).toHaveTextContent('CA');
  expect(band).toHaveTextContent('encaissé');
  expect(band).toHaveTextContent('reste à encaisser');
  expect(band).not.toHaveTextContent(/HT/);
});

test('rule 13 — a plugin card (hero.activity) draws the band too, as the server wrote it', () => {
  renderHero({ ...HERO, activity: { name: 'Bain nordique', notes: [] } });
  expect(screen.getByTestId('ht-collection-band')).toHaveTextContent('27868 €');
  expect(screen.getByTestId('ht-collection-band')).toHaveTextContent('CA HT');
  expect(screen.getAllByText(/27868 €/)).toHaveLength(1);
});

test('rule 11 — an empty window shows three zeros and an empty bar', () => {
  renderHero({ ...HERO, htCollection: { total: 0, collected: 0, remaining: 0, ratio: null } });
  const band = screen.getByTestId('ht-collection-band');
  expect(band.textContent.match(/0 €/g)).toHaveLength(3);
  expect(screen.getByTestId('ht-collection-collected')).toHaveStyle({ width: '0%' });
  expect(screen.queryByTestId('ht-collection-remaining')).not.toBeInTheDocument();
  expect(screen.getByRole('img', { name: '0 % encaissé' })).toBeInTheDocument();
});

test('an older payload without htCollection renders no band', () => {
  const { htCollection, ...old } = HERO;
  renderHero(old);
  expect(screen.queryByTestId('ht-collection-band')).not.toBeInTheDocument();
});
