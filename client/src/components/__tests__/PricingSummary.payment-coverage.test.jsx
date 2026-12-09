// specs/payments/fiche-payment-coverage.md rule 13 — the stay fiche's stored summary draws the server's per-line coverage and the payment chips; the live quote of a fiche being edited draws none.
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../theme';
import PricingSummary from '../PricingSummary';

const acompte = { paymentKey: 'bucket:deposit', label: 'Acompte', paidAt: '2026-12-01', amountCents: 9000 };  // date-literal-ok: pure function over stored dates, nothing compares them with today
const solde = { paymentKey: 'bucket:balance', label: 'Solde', paidAt: '2026-12-08', amountCents: 2100 };  // date-literal-ok: pure function over stored dates, nothing compares them with today
const stay = { paymentKey: 'settlement:9', label: 'Séjour entier', paidAt: '2026-12-09', amountCents: 500 };  // date-literal-ok: pure function over stored dates, nothing compares them with today
const cov = (lineId, state, settledCents, totalCents, payments) => ({
  lineId, state, settledCents, totalCents, payments,
});

const QUOTE = {
  nights: 2,
  nightlyBreakdown: [],
  totalPrice: 300,
  finalPrice: 321,
  accommodation: 300,
  optionLines: [{
    optionId: 5, title: 'Bouquet', quantity: 1, totalPrice: 21, originalTotalPrice: 21, offered: false, lineRef: 'line:reservation_options:5', coverage: cov('line:reservation_options:5', 'paid', 2100, 2100, [solde]),
  }],
  resourceLines: [],
  accommodationCoverage: cov('line:reservation_stay_lines:1', 'partial', 9000, 30000, [acompte]),
  payments: [
    { ...acompte, lineIds: ['line:reservation_stay_lines:1'] }, { ...solde, lineIds: ['line:reservation_options:5'] }, { ...stay, lineIds: [] },
  ],
};

const show = (mode, quote = QUOTE) => render(
  <ThemeProvider theme={theme}><PricingSummary quote={quote} form={{ depositAmount: 90, balanceAmount: 231 }} mode={mode} offeredOptionIds={new Set()} /></ThemeProvider>,
);

test('rule 13 — stored: the accommodation says how much of it is paid, the option is paid by the solde', () => {
  show('stored');
  expect(screen.getByText('Prix hébergement').closest('[data-coverage]').textContent).toMatch(/90,00\s€ sur 300,00\s€ · Acompte · 01\/12/);
  expect(screen.getByText('Bouquet').closest('[data-coverage]')).toHaveAttribute('data-coverage', 'paid');
  expect(within(screen.getByText('Bouquet').closest('[data-coverage]')).getByText('Solde · 08/12')).toBeInTheDocument();
});

test('rule 13 — stored: a chip per payment; the one filed on the whole stay selects no line and mutes them all', async () => {
  show('stored');
  expect(screen.getAllByRole('button').filter((b) => b.getAttribute('aria-pressed') !== null).map((b) => b.textContent)).toEqual([
    'Acompte · 01/12 · 90,00 €', 'Solde · 08/12 · 21,00 €', 'Séjour entier · 09/12 · 5,00 €',
  ]);
  await userEvent.click(screen.getByRole('button', { name: /^Séjour entier/ }));
  expect(screen.getByText('Bouquet').closest('[data-coverage]')).not.toHaveAttribute('data-picked');
  expect(screen.getByText('Bouquet').closest('[data-coverage]')).toHaveStyle({ opacity: '0.45' });
});

test('rule 13 — stored: the acompte chip picks the accommodation only', async () => {
  show('stored');
  await userEvent.click(screen.getByRole('button', { name: /^Acompte/ }));
  expect(screen.getByText('Prix hébergement').closest('[data-coverage]')).toHaveAttribute('data-picked', 'true');
  expect(screen.getByText('Bouquet').closest('[data-coverage]')).toHaveStyle({ opacity: '0.45' });
});

test('the live quote of a fiche being edited shows neither coverage nor chips', () => {
  show('live');
  expect(document.querySelector('[data-coverage]')).toBeNull();
  expect(screen.queryByRole('button', { name: /^Acompte/ })).toBeNull();
});

test('rule 13 — the live quote shows the coverage while the fiche shows its stored money (`showCoverage`), and not once it is edited', () => {
  const { rerender } = render(
    <ThemeProvider theme={theme}><PricingSummary quote={QUOTE} form={{}} showCoverage offeredOptionIds={new Set()} /></ThemeProvider>,
  );
  expect(screen.getByText('Bouquet').closest('[data-coverage]')).toHaveAttribute('data-coverage', 'paid');
  expect(screen.getByRole('button', { name: /^Acompte/ })).toBeInTheDocument();
  rerender(<ThemeProvider theme={theme}><PricingSummary quote={QUOTE} form={{}} offeredOptionIds={new Set()} /></ThemeProvider>);
  expect(document.querySelector('[data-coverage]')).toBeNull();
});
