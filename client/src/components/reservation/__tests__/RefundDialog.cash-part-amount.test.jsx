// specs/pricing/pricing-components.md rule 112 (loop t9 UI9-2) — the cash-part announcement describes the lines the dialog opened with: typing
// another amount drops it (« Reste 30,00 € » would be false once 60 € leave the caisse interne), putting the amount back restores it.
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import RefundDialog from '../RefundDialog';
import { echoPreview } from './refundDialogFake';

vi.mock('../../../services/reservationsApi', () => ({ __esModule: true, reservationsApi: { previewReservationRefund: vi.fn() } }));
import { reservationsApi } from '../../../services/reservationsApi';

beforeEach(() => {
  vi.clearAllMocks();
  reservationsApi.previewReservationRefund.mockImplementation(echoPreview([]));
});

const LINES = [{ bucket: 'options', label: 'Prestations complémentaires', amountTtc: 60 }];
const CASH = { amountTtc: 30, restTtc: 30, lines: [{ bucket: 'options', label: 'Prestations complémentaires', amountTtc: 30 }] };

test('rule 112 — another amount on the cash line drops the announcement, the proposed amount brings it back', async () => {
  render(<RefundDialog open onClose={vi.fn()} reservationId={7} refundableLines={[]} overpaymentTtc={60} overpaymentLines={LINES} cashPart={CASH} onSubmit={vi.fn()} />);
  expect(screen.getByText(/payés en espèces/)).toBeInTheDocument();
  const amount = screen.getByLabelText('Montant');
  const proposed = amount.value;
  await userEvent.clear(amount);
  await userEvent.type(amount, '60');
  expect(screen.getByRole('radio', { name: /Caisse interne/ })).toBeChecked();
  expect(screen.queryByText(/payés en espèces/)).toBeNull();
  await userEvent.clear(amount);
  await userEvent.type(amount, proposed);
  expect(screen.getByText(/payés en espèces/)).toBeInTheDocument();
});

test('rule 112 — removing the cash line drops the announcement', async () => {
  render(<RefundDialog open onClose={vi.fn()} reservationId={7} refundableLines={[]} overpaymentTtc={60} overpaymentLines={LINES} cashPart={CASH} onSubmit={vi.fn()} />);
  await userEvent.click(screen.getByRole('button', { name: 'Retirer la ligne' }));
  expect(screen.queryByText(/payés en espèces/)).toBeNull();
});

// rule 112 (loop t7 B7-3) — un trop-perçu fait d'une note en espèces ET d'une note par carte : la fenêtre s'ouvre sur la part espèces en « Caisse interne » (ses lignes, telles que le serveur
// les envoie) et dit ce qui reste à rembourser ensuite.
test('rule 112 — la part espèces est proposée en caisse interne, le reste annoncé', async () => {
  const onSubmit = vi.fn().mockResolvedValue();
  render(<RefundDialog open onClose={vi.fn()} reservationId={7} refundableLines={[]} overpaymentTtc={60} overpaymentLines={LINES} cashPart={CASH} onSubmit={onSubmit} />);
  expect(screen.getByText(/payés en espèces : rendus en caisse interne\. Reste 30,00\s€ à rembourser ensuite\./)).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer le remboursement' })).toBeEnabled());
  await userEvent.click(screen.getByRole('button', { name: 'Enregistrer le remboursement' }));
  const payload = onSubmit.mock.calls[0][0];
  expect(payload.method).toBe('internal');
  expect(payload.lines).toEqual([{ label: 'Trop-perçu', bucket: 'options', amountTtc: 30 }]);
  expect(payload).toMatchObject({ fromOverpayment: true, overpaymentTtc: 60 });
});

test('rule 112 — sans part espèces : rien n’est annoncé, la fenêtre s’ouvre sur tout le trop-perçu', async () => {
  const onSubmit = vi.fn().mockResolvedValue();
  render(<RefundDialog open onClose={vi.fn()} reservationId={7} refundableLines={[]} overpaymentTtc={60} overpaymentLines={LINES} onSubmit={onSubmit} />);
  expect(screen.queryByText(/payés en espèces/)).not.toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer le remboursement' })).toBeEnabled());
  await userEvent.click(screen.getByRole('button', { name: 'Enregistrer le remboursement' }));
  expect(onSubmit.mock.calls[0][0].method).toBe('transfer');
  expect(onSubmit.mock.calls[0][0].lines).toEqual([{ label: 'Trop-perçu', bucket: 'options', amountTtc: 60 }]);
});

// rule 112 (loop t8 UI8-4) — l'annonce « payés en espèces : rendus en caisse interne » ne vaut que tant que le moyen reste « Caisse interne » : un autre moyen la retire, y revenir la remet.
test('rule 112 — changer de moyen retire l’annonce de la part espèces ; revenir en caisse interne la remet', async () => {
  render(<RefundDialog open onClose={vi.fn()} reservationId={7} refundableLines={[]} overpaymentTtc={60} overpaymentLines={LINES} cashPart={CASH} onSubmit={vi.fn()} />);
  expect(screen.getByText(/payés en espèces/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole('radio', { name: /Virement/ }));
  expect(screen.queryByText(/payés en espèces/)).toBeNull();
  await userEvent.click(screen.getByRole('radio', { name: /Caisse interne/ }));
  expect(screen.getByText(/payés en espèces/)).toBeInTheDocument();
});
