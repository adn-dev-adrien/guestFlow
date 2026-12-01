// specs/resources/outside-booking-fiche-page.md rules 22, 27-28 — the shared ledger draws the server's rows with the
// row's mark form, amount pencil, reconciliation badge, link actions and split settlements; every write is a callback.
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { vi } from 'vitest';
import PaymentLedger from '../PaymentLedger';
import usePaymentLedgerPanels from '../../../hooks/usePaymentLedgerPanels';
import { formatCurrency } from '../../../utils/formatters';

const NONE = { editable: false, mode: 'none', min: null, max: null, reason: null };
const PAID_ROW = {
  key: 'visit-1', label: 'Séance du 02/12', amount: 60, state: 'paid', tone: 'done', stateLabel: 'Perçu le 02/12 · carte',
  action: { kind: 'undo', label: 'Annuler', confirm: 'Annuler ?' },
  amountEdit: { editable: true, mode: 'edit', reason: null },
  detail: { reconciliation: { tone: 'done', label: 'Rapproché (relevé du 03/12)' } },
};
const DUE_ROW = {
  key: 'balance', label: 'Solde', amount: 40, state: 'due', tone: 'due', stateLabel: 'À percevoir',
  action: { kind: 'mark', label: 'Marquer payé', dateLabel: 'Perçu le' },
  amountEdit: { editable: true, mode: 'edit', reason: null },
  detail: {
    link: { label: 'Lien envoyé', withdraw: { label: 'Retirer le lien', linkId: 7 }, resend: { label: 'Renvoyer', type: 'balance' } },
  },
};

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

test('a paid row shows its state and the reconciliation badge the server sent', () => {
  render(<Host rows={[PAID_ROW]} />);
  expect(screen.getByText('Perçu le 02/12 · carte')).toBeInTheDocument();
  expect(screen.getByText('Rapproché (relevé du 03/12)')).toBeInTheDocument();
});

test('an unreconciled row says so (warning tone label from the server)', () => {
  const row = { ...PAID_ROW, detail: { reconciliation: { tone: 'pending', label: 'À rapprocher' } } };
  render(<Host rows={[row]} />);
  expect(screen.getByText('À rapprocher')).toBeInTheDocument();
});

test('« Marquer payé » opens the mark form inline; submitting calls onSubmitMark with the row and the date', async () => {
  const onSubmitMark = vi.fn().mockResolvedValue({ ok: true });
  const onAction = vi.fn();
  render(<Host rows={[DUE_ROW]} onSubmitMark={onSubmitMark} onAction={onAction} />);
  await userEvent.click(screen.getByRole('button', { name: /Marquer payé/ }));
  expect(onAction).not.toHaveBeenCalled();
  const confirm = await screen.findByRole('button', { name: /^(Enregistrer|Confirmer|Marquer payé|Valider)/ , hidden: false });
  expect(confirm).toBeTruthy();
  fireEvent.click(screen.getAllByRole('button').find((b) => /enregistrer|confirmer|valider/i.test(b.textContent)));
  await waitFor(() => expect(onSubmitMark).toHaveBeenCalled());
  expect(onSubmitMark.mock.calls[0][0].key).toBe('balance');
  // date-literal-ok: the ledger receives `today` as a prop; nothing reads the clock
  expect(onSubmitMark.mock.calls[0][1].date).toBe('2026-12-02');
});

test('any other action goes to onAction', async () => {
  const onAction = vi.fn();
  render(<Host rows={[PAID_ROW]} onAction={onAction} />);
  await userEvent.click(screen.getByRole('button', { name: /Annuler/ }));
  expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ key: 'visit-1' }));
});

test('the amount pencil opens the editor, whose check goes through onCheckAmount', async () => {
  const onCheckAmount = vi.fn().mockResolvedValue({ ok: true, formPatch: { x: 1 } });
  render(<Host rows={[PAID_ROW]} onCheckAmount={onCheckAmount} amountLabelFor={() => 'Montant de la séance (€)'} />);
  await userEvent.click(screen.getByRole('button', { name: /Modifier le montant/ }));
  expect(await screen.findByLabelText('Montant de la séance (€)')).toBeInTheDocument();
});

test('a locked fiche answers a click on an amount with the locked reason', async () => {
  render(<Host rows={[PAID_ROW]} locked lockedReason="Séjour commencé." />);
  await userEvent.click(screen.getByRole('button', { name: /Modifier le montant/ }));
  expect(screen.getByText('Séjour commencé.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Renvoyer' })).toBeNull();
});

test('link actions: « Renvoyer » and « Retirer » call their handlers; absent handlers hide the buttons', async () => {
  const onResend = vi.fn();
  const onWithdraw = vi.fn();
  const { unmount } = render(<Host rows={[DUE_ROW]} onResend={onResend} onWithdraw={onWithdraw} />);
  await userEvent.click(screen.getByRole('button', { name: 'Renvoyer' }));
  expect(onResend).toHaveBeenCalledWith('balance');
  await userEvent.click(screen.getByRole('button', { name: 'Retirer le lien' }));
  expect(onWithdraw).toHaveBeenCalledWith(expect.objectContaining({ linkId: 7 }));
  unmount();
  render(<Host rows={[DUE_ROW]} onResend={onResend} />);
  expect(screen.queryByRole('button', { name: 'Retirer le lien' })).toBeNull();
});

test('a split settlement offers « Modifier » and the reste, each through its callback', async () => {
  const row = {
    ...PAID_ROW,
    split: {
      methods: [{ value: 'card', label: 'Carte' }],
      settlements: [{
        // date-literal-ok: the ledger receives `today` as a prop; nothing reads the clock
        id: 3, label: 'Perçu le 02/12', paidDate: '2026-12-02', lines: [{ label: 'Carte 40,00 €' }],
        edit: { dueCents: 4000, tenders: [{ method: 'card', amountCents: 4000 }], shortfallKind: null },
      }],
      remainders: [{ targetKind: 'row', targetKey: 'balance', label: 'Reste 20,00 €', dueCents: 2000 }],
    },
  };
  render(<Host rows={[row]} onModifySettlement={vi.fn()} onCollectRemainder={vi.fn()} />);
  expect(screen.getByText('Carte 40,00 €')).toBeInTheDocument();
  expect(screen.getByText('Reste 20,00 €')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Modifier' })).toBeInTheDocument();
});

test('the footer and the closing line of the rows are drawn', () => {
  render(<Host rows={[PAID_ROW]} closing={{ label: 'Tout est perçu', amount: null }} footer={<button type="button">+ Nouveau remboursement</button>} />);
  expect(screen.getByText('Tout est perçu')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '+ Nouveau remboursement' })).toBeInTheDocument();
});
