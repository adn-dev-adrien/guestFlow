import React from 'react';
import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import LedgerList from '../LedgerList';
import theme from '../../theme';

// specs/payments/payment-row-status.md rule 6 — the colour of a row is its status: `pending` (collected, awaited by the bank) is the info badge, `gap` the error one.
const fmt = (n) => `${n} €`;
const rows = [
  { key: 'a', label: 'Séance', amount: 50, tone: 'pending', stateLabel: 'Perçu le 26/12 · CB — attendu en banque' },
  { key: 'b', label: 'Acompte', amount: 20, tone: 'done', stateLabel: 'Rapproché le 27/12 · CB' },
  { key: 'c', label: 'Solde', amount: 30, tone: 'gap', stateLabel: 'Perçu le 20/12 · rien sur le compte' },
];

test('the three bank states wear three distinct badges', () => {
  render(<ThemeProvider theme={theme}><LedgerList rows={rows} formatAmount={fmt} /></ThemeProvider>);
  const classOf = (text) => screen.getByText(text).closest('.MuiChip-root').className;
  const classes = rows.map((r) => classOf(r.stateLabel));
  expect(new Set(classes).size).toBe(3);
});

test('a closing line awaited by the bank carries its words', () => {
  render(<LedgerList rows={[]} formatAmount={fmt} closing={{ label: 'Tout est perçu · 50,00 € attendu en banque', amount: null, tone: 'pending' }} />);
  const closing = screen.getByTestId('ledger-closing');
  expect(closing.textContent).toBe('Tout est perçu · 50,00 € attendu en banque');
});
