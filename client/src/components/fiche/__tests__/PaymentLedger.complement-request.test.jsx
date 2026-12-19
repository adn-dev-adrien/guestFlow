// specs/payments/complement-payment-request.md rule 1 — the complement row draws the server's request action; a click asks the complement.
// (same shared ledger as PaymentLedger.test.jsx.)
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { vi } from 'vitest';
import PaymentLedger from '../PaymentLedger';
import usePaymentLedgerPanels from '../../../hooks/usePaymentLedgerPanels';
import { formatCurrency } from '../../../utils/formatters';

function Host({ rows, ...props }) {
  const panels = usePaymentLedgerPanels();
  return (
    <ThemeProvider theme={createTheme()}>
      <PaymentLedger
        rows={rows}
        formatAmount={formatCurrency}
        panels={panels}
        // date-literal-ok: the ledger receives `today` as a prop; nothing reads the clock
        today="2026-12-02"
        onAction={vi.fn()}
        onSubmitMark={vi.fn().mockResolvedValue({ ok: true })}
        onCheckAmount={vi.fn()}
        onApplyAmount={vi.fn()}
        {...props}
      />
    </ThemeProvider>
  );
}

const ROW = {
  key: 'complement', label: "Complément d'arrivée", amount: 180, state: 'due', tone: 'due', stateLabel: "À percevoir à l'arrivée",
  action: null, amountEdit: { editable: false, mode: 'none', min: null, max: null, reason: null },
  detail: { request: { type: 'complement', label: 'Envoyer la demande de complément' } },
};

test('the request action asks the complement through the resend handler', async () => {
  const onResend = vi.fn();
  render(<Host rows={[ROW]} onResend={onResend} />);
  await userEvent.click(screen.getByRole('button', { name: 'Envoyer la demande de complément' }));
  expect(onResend).toHaveBeenCalledWith('complement');
});

test('no request action on a row the server did not offer it for', () => {
  render(<Host rows={[{ ...ROW, detail: {} }]} onResend={vi.fn()} />);
  expect(screen.queryByRole('button', { name: /demande de complément/ })).toBeNull();
});
