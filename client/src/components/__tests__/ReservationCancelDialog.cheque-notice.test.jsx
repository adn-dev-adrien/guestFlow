// specs/payments/cheque-planned-bank-date.md rule 31 — the server's sentence on a cheque not cashed yet, shown before the cancellation.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';

import ReservationCancelDialog from '../ReservationCancelDialog';
import { reservationsApi } from '../../services/reservationsApi';

vi.mock('../../services/reservationsApi', () => ({ reservationsApi: { getCancellationPreview: vi.fn() } }));

const figures = { cancellationReason: 'unpaid_balance', retainedDepositAmount: 0, indemnityAmount: 0, keptFromGuest: 0, writtenOffBalance: 180 };
const ROW = { reservationId: 7, clientName: 'Camille Test', clientEmail: '', propertyName: 'Gîte Test', startDate: '2026-09-18', endDate: '2026-09-25' }; // date-literal-ok: displayed only
const renderDialog = () => render(<ReservationCancelDialog open row={ROW} onClose={vi.fn()} onConfirm={vi.fn()} />);

test('the notice is shown, and the cancellation stays possible', async () => {
  reservationsApi.getCancellationPreview.mockResolvedValue({ ...figures, chequeNotice: 'Chèque pas encore encaissé : 180,00 €.' });
  renderDialog();
  expect(await screen.findByText('Chèque pas encore encaissé : 180,00 €.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Annuler le séjour' })).toBeEnabled();
});

test('no cheque, no notice', async () => {
  reservationsApi.getCancellationPreview.mockResolvedValue(figures);
  renderDialog();
  expect(await screen.findByText(/Solde abandonné/)).toBeInTheDocument();
  expect(screen.queryByText(/Chèque pas encore/)).toBeNull();
});
