// specs/payments/fiche-payment-coverage.md rule 13 — a payment that paid no line is named by its own words and the chip says what it covers (`scope`) after them.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../../theme';
import { SummaryCard } from '../SummaryRows';
import PaymentCoverageChips from '../PaymentCoverageChips';

const PAYMENTS = [
  {
    paymentKey: 'bucket:balance', label: 'Solde', paidAt: '2099-03-04', amountCents: 5000, lineIds: [], scope: 'Séjour entier',  // date-literal-ok: pure rendering of a stored date
  },
  {
    paymentKey: 'bucket:deposit', label: 'Acompte', paidAt: '2099-03-02', amountCents: 1200, lineIds: [], scope: 'Taxe de séjour',  // date-literal-ok: pure rendering of a stored date
  },
  {
    paymentKey: 'settlement:1', label: 'CB', paidAt: '2099-03-05', amountCents: 300, lineIds: [1],  // date-literal-ok: pure rendering of a stored date
  },
];

test('rule 13 — each chip reads its own name; the scope follows it, and a payment that paid a line has none', () => {
  render(<ThemeProvider theme={theme}><SummaryCard subtitle="Séjour"><PaymentCoverageChips payments={PAYMENTS} /></SummaryCard></ThemeProvider>);
  expect(screen.getByRole('button', { name: /^Solde · 04\/03 · .*50,00.*\s*· Séjour entier$/ })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^Acompte · 02\/03 · .*12,00.*\s*· Taxe de séjour$/ })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^CB · 05\/03 · .*3,00.*$/ })).toBeInTheDocument();
});
