// specs/site/promo-codes.md rules 3, 15 — the page: one card per code with what the server says (state, uses, discount granted, products in words),
// finished codes behind « Afficher les terminés (n) », the switch and the delete only where the server allows them.
import React from 'react';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import promoCodesApi from '../promoCodesApi';
import PromoCodesPage from '../PromoCodesPage';
import { code, matchMediaStub, renderWithShell } from './promoCodesFixtures';

vi.mock('../promoCodesApi', () => ({
  default: {
    list: vi.fn(), update: vi.fn(), remove: vi.fn(), targets: vi.fn(), generate: vi.fn(), uses: vi.fn(),
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  matchMediaStub();
  promoCodesApi.targets.mockResolvedValue({ targets: [] });
});

test('a card says the code, its value, window, products, state, uses and the discount granted', async () => {
  promoCodesApi.list.mockResolvedValue({ codes: [code()] });
  renderWithShell(<PromoCodesPage />);
  expect(await screen.findByText('NOEL25')).toBeInTheDocument();
  expect(screen.getByText('Actif')).toBeInTheDocument();
  expect(screen.getByText('−15 %')).toBeInTheDocument();
  expect(screen.getByText('Du 01/12/2026 à 00:00 au 31/12/2026 à 23:59')).toBeInTheDocument();
  expect(screen.getByText('Séjours : tous')).toBeInTheDocument();
  expect(screen.getByText('12 / 50 utilisations')).toBeInTheDocument();
  expect(screen.getByText('240,00 € accordés')).toBeInTheDocument();
  expect(screen.getByText('Newsletter de Noël')).toBeInTheDocument();
});

test('finished codes stay behind « Afficher les terminés (n) »', async () => {
  promoCodesApi.list.mockResolvedValue({
    codes: [code(), code({ id: 2, code: 'ETE24', state: 'ended', stateLabel: 'Terminé' }), code({ id: 3, code: 'FLASH', state: 'exhausted', stateLabel: 'Épuisé' })],
  });
  renderWithShell(<PromoCodesPage />);
  expect(await screen.findByText('NOEL25')).toBeInTheDocument();
  expect(screen.queryByText('ETE24')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Afficher les terminés (2)' }));
  expect(screen.getByText('ETE24')).toBeInTheDocument();
  expect(screen.getByText('FLASH')).toBeInTheDocument();
  expect(screen.getByText('Épuisé')).toBeInTheDocument();
});

test('an empty list says so; a failed load offers a retry', async () => {
  promoCodesApi.list.mockResolvedValueOnce({ codes: [] });
  const { unmount } = renderWithShell(<PromoCodesPage />);
  expect(await screen.findByText('Aucun code promo pour le moment.')).toBeInTheDocument();
  unmount();
  promoCodesApi.list.mockRejectedValueOnce(new Error('x')).mockResolvedValueOnce({ codes: [code()] });
  renderWithShell(<PromoCodesPage />);
  await userEvent.click(await screen.findByRole('button', { name: 'Réessayer' }));
  expect(await screen.findByText('NOEL25')).toBeInTheDocument();
});

test('« Désactiver » flips the switch; « Supprimer » is offered only to a code that never served, and asks first', async () => {
  promoCodesApi.list.mockResolvedValue({ codes: [code({ deletable: false }), code({ id: 2, code: 'FRESH', used: 0, deletable: true })] });
  promoCodesApi.update.mockResolvedValue({ code: code() });
  promoCodesApi.remove.mockResolvedValue({ success: true });
  renderWithShell(<PromoCodesPage />);
  await userEvent.click(await screen.findByRole('button', { name: 'Actions du code NOEL25' }));
  expect(screen.queryByRole('menuitem', { name: 'Supprimer' })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('menuitem', { name: 'Désactiver' }));
  await waitFor(() => expect(promoCodesApi.update).toHaveBeenCalledWith(1, { disabled: true }));
  await userEvent.click(screen.getByRole('button', { name: 'Actions du code FRESH' }));
  await userEvent.click(screen.getByRole('menuitem', { name: 'Supprimer' }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText('Supprimer le code FRESH ? Il n’a jamais servi.')).toBeInTheDocument();
  await userEvent.click(within(dialog).getByRole('button', { name: 'Supprimer' }));
  await waitFor(() => expect(promoCodesApi.remove).toHaveBeenCalledWith(2));
});
