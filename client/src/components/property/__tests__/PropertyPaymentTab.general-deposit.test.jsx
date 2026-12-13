// specs/payments/quote-full-or-installments.md rule 2 — while the establishment asks no acompte (the server says so), the logement's « Demander un
// acompte » block is not drawn; the payment and caution card stays, named for a single payment.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../../theme';
import PropertyPaymentTab from '../PropertyPaymentTab';
import { LIMITS } from './propertyLimitsFixtures';

const renderTab = (form) => render(
  <ThemeProvider theme={theme}>
    <PropertyPaymentTab form={{ cancelAfterBalanceDueDays: 7, ...form }} updateField={vi.fn()} onZeroFocus={vi.fn()} limits={LIMITS} />
  </ThemeProvider>,
);

test('general acompte off: no « Demander un acompte » switch, no percentage, even when the logement still stores one', () => {
  renderTab({ generalDepositOff: true, depositEnabled: 1, depositPercent: 30 });
  expect(screen.queryByRole('switch', { name: 'Demander un acompte' })).not.toBeInTheDocument();
  expect(screen.queryByLabelText('% acompte')).not.toBeInTheDocument();
  expect(screen.getByText('Paiement & caution')).toBeInTheDocument();
});

test('general acompte on: the logement\'s block is there as before', () => {
  renderTab({ generalDepositOff: false, depositEnabled: 1, depositPercent: 30 });
  expect(screen.getByRole('switch', { name: 'Demander un acompte' })).toBeChecked();
  expect(screen.getByText('Solde & caution')).toBeInTheDocument();
});

test('a payload without the flag keeps the block (an older server)', () => {
  renderTab({ depositEnabled: 0 });
  expect(screen.getByRole('switch', { name: 'Demander un acompte' })).not.toBeChecked();
});

test('a new logement (no payload, so no flag on the form): the limits the server sends say the establishment asks no acompte', () => {
  render(
    <ThemeProvider theme={theme}>
      <PropertyPaymentTab form={{ cancelAfterBalanceDueDays: 7 }} updateField={vi.fn()} onZeroFocus={vi.fn()} limits={{ ...LIMITS, generalDepositOff: true }} />
    </ThemeProvider>,
  );
  expect(screen.queryByRole('switch', { name: 'Demander un acompte' })).not.toBeInTheDocument();
});
