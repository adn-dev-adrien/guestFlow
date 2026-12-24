// specs/payments/cheque-planned-bank-date.md rules 1, 3 — a pending complement settled by cheque from the home.
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';

const pluginRequest = vi.fn();
vi.mock('../../sdk', async () => {
  const { default: AttentionCard } = await import('../../../components/AttentionCard');
  const { default: ChequeDateField } = await import('../../../components/ChequeDateField');
  const dates = await import('../../../utils/chequeDate');
  return { api: { pluginRequest: (...args) => pluginRequest(...args) }, AttentionCard, withFrom: (path) => path, ChequeDateField, ...dates };
});

import ArrivalPendingAlert from '../ArrivalPendingAlert';

const LINE = {
  key: '9:complement', reservationId: 9, reservationNumber: '1287', client: 'Martin', item: 'complement', text: 'Complément 123 €',
  actions: [{ mode: 'card', label: 'CB' }, { mode: 'cheque', label: 'Chèque' }],
};

test('« Chèque » opens the date under the line, then posts the mode and the date', async () => {
  pluginRequest.mockResolvedValueOnce({ items: [LINE] }).mockResolvedValueOnce({ items: [] });
  const user = userEvent.setup();
  render(<MemoryRouter><ArrivalPendingAlert attention={{ key: 'arrival-pending', severity: 'todo', count: 1, title: 'En attente' }} /></MemoryRouter>);
  await user.click(await screen.findByRole('button', { name: 'Chèque' }));
  expect(pluginRequest).toHaveBeenCalledTimes(1);
  const planned = screen.getByLabelText('Encaissement prévu le').value;
  await user.click(screen.getByRole('button', { name: 'Encaisser le chèque' }));
  await waitFor(() => expect(pluginRequest).toHaveBeenLastCalledWith('/reservations/9/pending/settle', {
    method: 'POST', body: { item: 'complement', mode: 'cheque', plannedBankDate: planned },
  }));
});

test('the server’s warning stays on screen once the line is gone', async () => {
  pluginRequest.mockReset();
  const message = 'Paiement enregistré sans la date du chèque : la saisir depuis la fiche.';
  pluginRequest.mockResolvedValueOnce({ items: [LINE] }).mockResolvedValueOnce({ items: [], warning: { code: 'SPLIT_NOT_RECORDED', message } });
  const user = userEvent.setup();
  render(<MemoryRouter><ArrivalPendingAlert attention={{ key: 'arrival-pending', severity: 'todo', count: 1, title: 'En attente' }} /></MemoryRouter>);
  await user.click(await screen.findByRole('button', { name: 'Chèque' }));
  await user.click(screen.getByRole('button', { name: 'Encaisser le chèque' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(message);
});
