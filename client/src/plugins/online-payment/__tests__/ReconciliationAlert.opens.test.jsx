// specs/accounting/reconciliation-row-opens-fiche.md rule 11 — the home's « Écarts de règlement »: a line opens what the server names in
// `reservation.opens` (a stay's fiche, a passage), and a line with none is drawn, not linked. Fictional data only.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';

vi.mock('../../../services/paymentsApi', () => ({ __esModule: true, paymentsApi: { getReconciliation: vi.fn() } }));
import { paymentsApi } from '../../../services/paymentsApi';
import ReconciliationAlert from '../ReconciliationAlert';
import { gap } from './reconciliationFixtures';

const ATTENTION = { key: 'reconciliation-gaps', severity: 'todo', count: 3, title: 'Écarts de règlement', detail: '3 lignes' };
const line = (key, clientHeading, opens) => gap({ key, clientHeading, reservation: { id: null, clientName: clientHeading, platform: 'direct', opens, number: null } });

test('a gap opens its stay or its passage; a gap with no target is drawn without a link', async () => {
  paymentsApi.getReconciliation.mockResolvedValue({ items: [line('a', 'Luca Rossi', '/reservations/7'), line('b', 'Charlotte Kieffer', '/passages/7'), line('c', 'Vente isolée', null)] });
  render(<MemoryRouter><ReconciliationAlert attention={ATTENTION} /></MemoryRouter>);
  expect(await screen.findByRole('link', { name: 'Ouvrir la fiche de Luca Rossi' })).toHaveAttribute('href', expect.stringContaining('/reservations/7'));
  expect(screen.getByRole('link', { name: 'Ouvrir la fiche de Charlotte Kieffer' })).toHaveAttribute('href', expect.stringContaining('/passages/7'));
  expect(screen.getByText(/Vente isolée/)).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /Vente isolée/ })).toBeNull();
});
