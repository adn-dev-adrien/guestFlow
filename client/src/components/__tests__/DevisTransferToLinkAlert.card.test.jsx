// specs/payments/quote-full-or-installments.md rules 18-19 — the home card « Virement à rattacher à un devis »: the server's reason in words, « Confirmer » only when the
// server says the amount names a choice (and the refusal of the server shown on the row), « Ouvrir le devis » to decide by hand; nothing when the list is empty.
import React from 'react';
import { render as rtlRender, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';

const mockNavigate = vi.fn();
vi.mock('react-router', async (importOriginal) => ({ ...(await importOriginal()), useNavigate: () => mockNavigate }));
vi.mock('../../services/dashboardApi', () => ({ __esModule: true, dashboardApi: { getDevisTransfersToLink: vi.fn() } }));
vi.mock('../../services/paymentsApi', () => ({ __esModule: true, paymentsApi: { confirmDevisTransfer: vi.fn() } }));

import { dashboardApi } from '../../services/dashboardApi';
import { paymentsApi } from '../../services/paymentsApi';
import DevisTransferToLinkAlert from '../DevisTransferToLinkAlert';

const ATTENTION = { key: 'devis-transfer-to-link', severity: 'todo', count: 2, title: 'Virement à rattacher à un devis', detail: '2 virements à confirmer' };
const render = (ui) => rtlRender(<MemoryRouter>{ui}</MemoryRouter>);
const NAMED = {
  creditId: 'tx-1', devisId: 7, devisNumber: '2026-12-004', clientName: 'Camille Martin', amountLabel: '300 €', counterparty: 'M. MARTIN',
  reason: 'Montant exact et nom du client, sans le numéro du devis', choice: 'installments', choiceLabel: 'Ce montant correspond à l’acompte (3 fois)', canConfirm: true, canOpenDevis: true,
};
const OTHER_AMOUNT = {
  creditId: 'tx-2', devisId: 8, devisNumber: '2026-12-005', clientName: 'Marie Durand', amountLabel: '123,45 €', counterparty: '',
  reason: 'Numéro du devis, mais un autre montant que ceux proposés', choice: null, choiceLabel: null, canConfirm: false, canOpenDevis: true,
};

beforeEach(() => { vi.clearAllMocks(); });

test('each credit with its devis, its amount and its reason in the server\'s words', async () => {
  dashboardApi.getDevisTransfersToLink.mockResolvedValue({ alerts: [NAMED, OTHER_AMOUNT] });
  render(<DevisTransferToLinkAlert attention={ATTENTION} />);
  expect(await screen.findByText('Devis 2026-12-004 — Camille Martin')).toBeInTheDocument();
  expect(screen.getByText('300 €')).toBeInTheDocument();
  expect(screen.getByText(/Montant exact et nom du client, sans le numéro du devis · M\. MARTIN/)).toBeInTheDocument();
  expect(screen.getByText('Ce montant correspond à l’acompte (3 fois)')).toBeInTheDocument();
  expect(screen.getByText(/Numéro du devis, mais un autre montant/)).toBeInTheDocument();
});

test('« Confirmer » only where the server allows it; a click confirms with the choice the amount makes, then the list is read again', async () => {
  dashboardApi.getDevisTransfersToLink.mockResolvedValueOnce({ alerts: [NAMED, OTHER_AMOUNT] }).mockResolvedValue({ alerts: [OTHER_AMOUNT] });
  paymentsApi.confirmDevisTransfer.mockResolvedValue({ ok: true });
  render(<DevisTransferToLinkAlert attention={ATTENTION} />);
  const confirm = await screen.findByRole('button', { name: 'Confirmer le devis 2026-12-004' });
  expect(screen.queryByRole('button', { name: 'Confirmer le devis 2026-12-005' })).toBeNull();
  await userEvent.click(confirm);
  expect(paymentsApi.confirmDevisTransfer).toHaveBeenCalledWith('tx-1', { devisId: 7, choice: 'installments' });
  await waitFor(() => expect(screen.queryByText('Devis 2026-12-004 — Camille Martin')).toBeNull());
  expect(screen.getByText('Devis 2026-12-005 — Marie Durand')).toBeInTheDocument();
});

test('a refusal of the server stays on its row: nothing is hidden, nothing converted', async () => {
  dashboardApi.getDevisTransfersToLink.mockResolvedValue({ alerts: [NAMED] });
  paymentsApi.confirmDevisTransfer.mockRejectedValue(new Error('Les dates ne sont plus libres : le devis n’est pas converti.'));
  render(<DevisTransferToLinkAlert attention={ATTENTION} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Confirmer le devis 2026-12-004' }));
  expect(await screen.findByText('Les dates ne sont plus libres : le devis n’est pas converti.')).toBeInTheDocument();
  expect(screen.getByText('Devis 2026-12-004 — Camille Martin')).toBeInTheDocument();
});

test('« Ouvrir le devis » opens the devis editor; nothing at all when the list is empty', async () => {
  dashboardApi.getDevisTransfersToLink.mockResolvedValue({ alerts: [OTHER_AMOUNT] });
  const shown = render(<DevisTransferToLinkAlert attention={ATTENTION} />);
  await userEvent.click(await screen.findByRole('button', { name: 'Ouvrir le devis 2026-12-005' }));
  expect(mockNavigate).toHaveBeenCalledWith('/reservations/new?mode=devis&devisId=8');
  shown.unmount();
  dashboardApi.getDevisTransfersToLink.mockResolvedValue({ alerts: [] });
  const empty = render(<DevisTransferToLinkAlert attention={ATTENTION} />);
  await waitFor(() => expect(dashboardApi.getDevisTransfersToLink).toHaveBeenCalledTimes(2));
  expect(empty.container.firstChild).toBeNull();
});
