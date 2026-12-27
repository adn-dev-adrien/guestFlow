// specs/reservations/reservation-fiche-declutter.md rule 20 — « Ventes du séjour » folded on one line.
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';

vi.mock('../../services/reservationsApi', () => ({ reservationsApi: { getSaleDetail: vi.fn(), patchExtraLine: vi.fn(), quoteExtraSale: vi.fn(), sellExtra: vi.fn() } }));
import { reservationsApi } from '../../services/reservationsApi';
import ExtraSalesPanel from '../ExtraSalesPanel';

const line = (ref, label) => ({ ref, kind: 'option', label, quantity: 1, totalCents: 4000, sourceLabel: 'Fiche', status: 'dueAtArrival', statusLabel: 'À payer à l’arrivée', discountCents: 0 });
const DETAIL = { lines: [line('a', 'Bain nordique'), line('b', 'Bois')], totals: { dueCents: 8000 } };

beforeEach(() => {
  vi.clearAllMocks();
  reservationsApi.getSaleDetail.mockResolvedValue(DETAIL);
});

test('one line: the number of lines, what remains to pay, « Ajouter un produit »; the lines are folded', async () => {
  render(<ExtraSalesPanel reservationId={12} />);
  expect(await screen.findByText(/2 lignes · reste à payer 80,00/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Ajouter un produit' })).toBeInTheDocument();
  expect(screen.queryByText('Bain nordique')).not.toBeInTheDocument();
});

test('« Détail » unfolds the lines and « Masquer le détail » folds them', async () => {
  const user = userEvent.setup();
  render(<ExtraSalesPanel reservationId={12} />);
  const toggle = await screen.findByRole('button', { name: 'Détail' });
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await user.click(toggle);
  expect(screen.getByText('Bain nordique')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Masquer le détail' }));
  expect(screen.queryByText('Bain nordique')).not.toBeInTheDocument();
});

test('a failed read stays in view while folded', async () => {
  reservationsApi.getSaleDetail.mockRejectedValue(new Error('x'));
  render(<ExtraSalesPanel reservationId={12} />);
  expect(await screen.findByText('Ventes du séjour indisponibles.')).toBeInTheDocument();
});

test('a sale just added unfolds the lines', async () => {
  reservationsApi.sellExtra.mockResolvedValue({ saleDetail: DETAIL });
  reservationsApi.quoteExtraSale.mockResolvedValue({ totalCents: 4000, lines: [{ momentLabel: 'À payer à l’arrivée', merged: false }] });
  const user = userEvent.setup();
  render(<ExtraSalesPanel reservationId={12} articles={[{ articleRef: 'option:5', label: 'Bain nordique' }]} />);
  await user.click(await screen.findByRole('button', { name: 'Ajouter un produit' }));
  await user.click(screen.getByRole('combobox', { name: 'Produit' }));
  await user.click(await screen.findByRole('option', { name: 'Bain nordique' }));
  await waitFor(() => expect(reservationsApi.quoteExtraSale).toHaveBeenCalled());
  await screen.findByText(/40,00/, { selector: '[role="dialog"] *' });
  await user.click(screen.getByRole('button', { name: 'Ajouter' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Masquer le détail' })).toBeInTheDocument());
});
