import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../theme';
import PricingSummary from '../PricingSummary';

// specs/payments/reservation-payment-ledger.md rules 78-79 — « Prix hébergement › » is the toggle, the amount stays on its row, one caption
// (« 2 nuits » + the coverage words), and the fold lists the server's lines then its Total, every amount in its own right-hand element.

const solde = { paymentKey: 'bucket:balance', label: 'Solde', paidAt: '2026-11-03', amountCents: 142300 };  // date-literal-ok: pure function over stored dates, nothing compares them with today
const DETAIL = {
  lines: [
    { kind: 'night', label: 'Nuit 1 · jeu. 24/12 · Noël', amount: 972 },
    { kind: 'night', label: 'Nuit 2 · ven. 25/12 · Noël', amount: 451 },
    { kind: 'extraGuests', label: 'Voyageur supplémentaire', detail: '1 × 25 € × 2 nuits', amount: 50 },
  ],
  total: 1473,
};
const QUOTE = { nights: 2, totalPrice: 1423, accommodation: 1473, finalPrice: 1473, optionLines: [], resourceLines: [], accommodationDetail: DETAIL };

const show = (quote = QUOTE) => render(
  <ThemeProvider theme={theme}><PricingSummary quote={quote} form={{ depositAmount: 0, balanceAmount: 1473 }} mode="stored" accommodationDiscountedPriceDisplay={1473} offeredOptionIds={new Set()} /></ThemeProvider>,
);

test('the label is the toggle: collapsed, then open with the lines and a Total, amounts on the right', async () => {
  show();
  const toggle = screen.getByRole('button', { name: 'Prix hébergement' });
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByText('Nuit 1 · jeu. 24/12 · Noël')).not.toBeInTheDocument();
  await userEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const night = screen.getByText('Nuit 1 · jeu. 24/12 · Noël').parentElement;
  expect(night.lastElementChild).toHaveTextContent(/972,00\s€/);
  expect(screen.getByText('Voyageur supplémentaire · 1 × 25 € × 2 nuits').parentElement.lastElementChild).toHaveTextContent(/50,00\s€/);
  expect(screen.getByText('Total').parentElement.lastElementChild).toHaveTextContent(/1\s?473,00\s€/);
  expect(screen.queryByText(/Détail/)).not.toBeInTheDocument();
});

test('one caption: « 2 nuits » alone, or followed by the coverage words', () => {
  const { unmount } = show();
  expect(screen.getByText('2 nuits')).toBeInTheDocument();
  unmount();
  show({ ...QUOTE, accommodationCoverage: { lineId: 'l1', state: 'partial', settledCents: 142300, totalCents: 147300, payments: [solde] } });
  const frame = screen.getByRole('button', { name: 'Prix hébergement' }).closest('[data-coverage]');
  expect(within(frame).getByText(/^2 nuits · 1\s?423,00\s€ sur 1\s?473,00\s€ · Solde · 03\/11$/)).toBeInTheDocument();
});

test('no detail: plain label, no toggle, caption unchanged', () => {
  show({ ...QUOTE, accommodationDetail: { lines: [], total: 0 } });
  expect(screen.queryByRole('button', { name: 'Prix hébergement' })).not.toBeInTheDocument();
  expect(screen.getByText('Prix hébergement')).toBeInTheDocument();
  expect(screen.getByText('2 nuits')).toBeInTheDocument();
});
