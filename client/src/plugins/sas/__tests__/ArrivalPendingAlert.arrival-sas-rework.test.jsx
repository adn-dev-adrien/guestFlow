// specs/sas/arrival-sas-rework.md rule 38 — « En attente » on the home: one line per pending item with its actions, a line leaving once settled.
import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';

const pluginRequest = vi.fn();
vi.mock('../../sdk', async () => {
  const { default: AttentionCard } = await import('../../../components/AttentionCard');
  return { api: { pluginRequest: (...args) => pluginRequest(...args) }, AttentionCard, withFrom: (path) => path };
});

import ArrivalPendingAlert from '../ArrivalPendingAlert';

const ATTENTION = { key: 'arrival-pending', severity: 'todo', count: 2, title: 'En attente', detail: '1 séjour à régler' };
const CAUTION = {
  key: '9:caution', reservationId: 9, reservationNumber: '1287', client: 'Martin', item: 'caution', text: 'Caution 500 €', amount: 500,
  actions: [{ mode: 'received', label: 'Reçue' }, { mode: 'waived', label: 'Pas de caution' }],
};
const COMPLEMENT = {
  key: '9:complement', reservationId: 9, reservationNumber: '1287', client: 'Martin', item: 'complement', text: 'Complément 123 €', amount: 123,
  actions: [{ mode: 'card', label: 'CB / Chèque' }, { mode: 'cash', label: 'Liquide' }, { mode: 'end', label: 'En fin de séjour' }],
};
const renderAlert = () => render(<MemoryRouter><ArrivalPendingAlert attention={ATTENTION} /></MemoryRouter>);

beforeEach(() => vi.clearAllMocks());

test('lines in the server\'s words, each with its actions; the stay opens its fiche', async () => {
  pluginRequest.mockResolvedValue({ items: [CAUTION, COMPLEMENT] });
  renderAlert();
  expect((await screen.findAllByText(/Résa 1287 · Martin/)).length).toBe(2);
  expect(screen.getByText(/Caution 500 €/)).toBeInTheDocument();
  expect(screen.getByText(/Complément 123 €/)).toBeInTheDocument();
  ['Reçue', 'Pas de caution', 'CB / Chèque', 'Liquide', 'En fin de séjour'].forEach((name) => expect(screen.getByRole('button', { name })).toBeInTheDocument());
  expect(screen.getAllByRole('link')[0]).toHaveAttribute('href', '/reservations/9');
});

test('an action settles through the server path and the line leaves the list', async () => {
  pluginRequest.mockResolvedValueOnce({ items: [CAUTION, COMPLEMENT] }).mockResolvedValueOnce({ ok: true, items: [COMPLEMENT] });
  renderAlert();
  await userEvent.setup().click(await screen.findByRole('button', { name: 'Reçue' }));
  await waitFor(() => expect(pluginRequest).toHaveBeenCalledWith('/reservations/9/pending/settle', { method: 'POST', body: { item: 'caution', mode: 'received' } }));
  await waitFor(() => expect(screen.queryByText(/Caution 500 €/)).toBeNull());
  expect(screen.getByText(/Complément 123 €/)).toBeInTheDocument();
});

test('nothing pending, nothing drawn', async () => {
  pluginRequest.mockResolvedValue({ items: [] });
  const { container } = renderAlert();
  await waitFor(() => expect(pluginRequest).toHaveBeenCalled());
  expect(within(container).queryByText('En attente')).toBeNull();
});
