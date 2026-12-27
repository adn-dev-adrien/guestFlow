// specs/payments/quote-full-or-installments.md rule 31 — the sentence printed on the devis is captioned as such in the « Règlement » block.
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../../theme';
import QuoteSettlementBlock from '../QuoteSettlementBlock';

const control = (over = {}) => ({ on: true, followsGeneral: false, open: true, eligible: true, count: 3, minCount: 2, maxCount: 6, changedSinceSent: false, note: null, ...over });
// date-literal-ok: fixed server payload, nothing compares with today
const rows = (n) => Array.from({ length: n }, (_, k) => ({ number: k + 1, label: k === 0 ? 'Acompte' : `Échéance ${k + 1}`, amount: 1200 / n, dueDate: `2027-0${k + 1}-10`, reference: `2026-12-004 REF${k + 1}` }));
const offer = (n, over = {}) => ({
  full: { amount: 1200, dueDate: '2026-12-20', reference: '2026-12-004 INTEGRAL' }, // date-literal-ok: fixed payload
  installments: n ? rows(n) : null,
  control: control({ count: n || 3, on: Boolean(n) }),
  ...over,
});

function show(props = {}) {
  const onChange = vi.fn();
  render(
    <ThemeProvider theme={theme}>
      <QuoteSettlementBlock offered={1} count={3} onChange={onChange} paymentOffer={offer(3)} {...props} />
    </ThemeProvider>,
  );
  return onChange;
}

test('the hold sentence is captioned « Mention imprimée sur le devis »', () => {
  show();
  expect(screen.getByText('Mention imprimée sur le devis')).toBeInTheDocument();
  expect(screen.getByText(/Tant que l’acompte n’est pas réglé/)).toBeInTheDocument();
});
