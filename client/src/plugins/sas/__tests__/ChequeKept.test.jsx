// specs/payments/cheque-planned-bank-date.md rule 10 — each recorded cheque is said for itself, with its own date and amount.
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import ChequeKept from '../ChequeKept';

// date-literal-ok: only printed, never compared with today
const lines = [{ plannedBankDate: '2026-12-05', amount: 180 }, { plannedBankDate: '2026-12-24', amount: 424.8 }];

describe('ChequeKept', () => {
  it('says one line per cheque when several paid the block, never their total', () => {
    // date-literal-ok: only printed, never compared with today
    render(<ChequeKept cheque={{ plannedBankDate: '2026-12-05', amount: 604.8, lines }} />);
    expect(screen.getByText(/Chèque · 180,00\s€ · encaissement prévu le 05\/12\/2026/)).toBeInTheDocument();
    expect(screen.getByText(/Chèque · 424,80\s€ · encaissement prévu le 24\/12\/2026/)).toBeInTheDocument();
    expect(screen.queryByText(/604,80/)).toBeNull();
  });

  it('says no cheque amount on a block the rest of that payment settled', () => {
    // date-literal-ok: only printed, never compared with today
    render(<ChequeKept cheque={{ plannedBankDate: '2026-12-05', amount: 0 }} />);
    expect(screen.getByText('Réglé avec le séjour')).toBeInTheDocument();
    expect(screen.queryByText(/Chèque ·/)).toBeNull();
  });
});
