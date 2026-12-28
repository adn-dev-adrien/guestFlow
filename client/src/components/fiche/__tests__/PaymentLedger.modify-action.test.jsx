// specs/payments/payment-row-status.md rule 2 — a paid row carries its payment: its « Modifier » opens the form of the settlement it holds, never the host's `onAction`.
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { vi } from 'vitest';
import PaymentLedger from '../PaymentLedger';
import usePaymentLedgerPanels from '../../../hooks/usePaymentLedgerPanels';
import { formatCurrency } from '../../../utils/formatters';

const ROW = {
  key: 'seance', label: 'Séance', amount: 50, state: 'paid', tone: 'pending', stateLabel: 'Perçu le 26/12 · CB — attendu en banque',
  action: { kind: 'modify', label: 'Modifier' },
  amountEdit: { editable: false, mode: 'locked', reason: 'Montant figé' },
  split: {
    methods: [{ value: 'card', label: 'CB' }],
    // date-literal-ok: a fixed payment day, only worded as 26/12
    settlements: [{ id: 9, paidDate: '2026-12-26', label: 'Perçu le 26/12', lines: [{ label: 'CB 50,00 €' }], shortfall: null, edit: { dueCents: 5000, tenders: [{ method: 'card', amountCents: 5000, internal: false }], shortfallKind: null } }],
    remainders: [], overpaid: [],
  },
};

function Host({ onAction }) {
  const panels = usePaymentLedgerPanels();
  return (
    <ThemeProvider theme={createTheme()}>
      <PaymentLedger
        rows={[ROW]}
        formatAmount={formatCurrency}
        panels={panels}
        // date-literal-ok: the ledger receives `today` as a prop; nothing reads the clock
        today="2026-12-28"
        onAction={onAction}
        onSubmitMark={vi.fn()}
        onCheckAmount={vi.fn()}
        onApplyAmount={vi.fn()}
        onModifySettlement={vi.fn()}
      />
    </ThemeProvider>
  );
}

test('the row\'s « Modifier » opens its settlement\'s form and does not reach the host', () => {
  const onAction = vi.fn();
  render(<Host onAction={onAction} />);
  fireEvent.click(screen.getByRole('button', { name: 'Modifier : Séance' }));
  expect(onAction).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: /enregistrer/i })).toBeInTheDocument();
});
