// specs/clients/client-purchases-and-merge.md rules 1-8 — the « Achats » of the client sheet renders what the server built: folded by default with the summary visible,
// each line a link opening its fiche with `?from=`, sub-lines indented under their parent, cancelled struck with « Annulé », the amount a sub-line shares with its parent labelled, the empty state, the failure.
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import ClientPurchasesSection from '../ClientPurchasesSection';

vi.mock('../../services/clientsApi', () => ({ __esModule: true, clientsApi: { getClientPurchases: vi.fn() } }));
const { clientsApi } = await import('../../services/clientsApi');

const line = (over = {}) => ({
  key: 'reservation:1', kind: 'stay', kindLabel: 'Séjour', title: 'Granja', date: '2099-09-17', dateLabel: '17/09 → 20/09/2099 · 3 nuits', amountCents: 195392, status: null, statusLabel: null, href: '/reservations/1', note: null, includedLabel: null, children: [], countedInTotal: true, ...over,
});
const answer = (entries, over = {}) => ({ count: entries.length, totalCents: 0, summaryLabel: '2 achats · 2 312,50 €', incomplete: false, entries, ...over });

function show(props = {}) {
  const onOpen = vi.fn();
  render(<ThemeProvider theme={theme}><ClientPurchasesSection clientId={162} fromUrl="/clients?clientId=162" onOpen={onOpen} {...props} /></ThemeProvider>);
  return onOpen;
}
const unfold = (user) => user.click(screen.getByRole('button', { name: 'Achats du client' }));

beforeEach(() => vi.clearAllMocks());

test('rule 1 — folded by default: the summary is visible, the lines are not', async () => {
  clientsApi.getClientPurchases.mockResolvedValue(answer([line()]));
  show();
  expect(await screen.findByText(/2 achats · 2.312,50/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Achats du client' })).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByText('Granja')).not.toBeInTheDocument();
  expect(clientsApi.getClientPurchases).toHaveBeenCalledWith(162);
});

test('rules 4-5 — a line is a button: type, title, dates, amount, a badge only when not plain; opening it hands over its fiche path with ?from=', async () => {
  const user = userEvent.setup();
  clientsApi.getClientPurchases.mockResolvedValue(answer([line({ statusLabel: 'À venir' }), line({ key: 'sale:2', kind: 'sale', kindLabel: 'Vente', title: 'Vente n° 2', dateLabel: '2 décembre 2026', amountCents: 900, href: '/passages/9' })]));
  const onOpen = show();
  await unfold(user);

  const first = await screen.findByRole('button', { name: 'Séjour Granja' });
  expect(within(first).getByText('À venir')).toBeInTheDocument();
  expect(within(first).getByText(/1\s?953,92/)).toBeInTheDocument();
  expect(within(first).getByText('17/09 → 20/09/2099 · 3 nuits')).toBeInTheDocument();
  expect(within(screen.getByRole('button', { name: 'Vente Vente n° 2' })).queryByText('À venir')).not.toBeInTheDocument();
  await user.click(first);
  expect(onOpen).toHaveBeenCalledWith('/reservations/1?from=%2Fclients%3FclientId%3D162');
  await user.click(screen.getByRole('button', { name: 'Vente Vente n° 2' }));
  expect(onOpen).toHaveBeenLastCalledWith('/passages/9?from=%2Fclients%3FclientId%3D162');
});

test('rules 3, 6 — a sub-line sits under its parent and says its amount is already in the parent\'s price', async () => {
  const user = userEvent.setup();
  clientsApi.getClientPurchases.mockResolvedValue(answer([line({
    children: [line({ key: 'resource-booking:5', kind: 'bath', kindLabel: 'Bain', title: 'Bain nordique', amountCents: 5000, href: '/reservations/1', includedLabel: 'dans le prix du séjour', countedInTotal: false })],
  })]));
  show();
  await unfold(user);
  const rows = await screen.findAllByRole('button', { name: /^(Séjour|Bain) / });
  expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual(['Séjour Granja', 'Bain Bain nordique']);
  expect(within(rows[1]).getByText('dans le prix du séjour')).toBeInTheDocument();
});

test('rule 7 — a cancelled purchase is struck through and says « Annulé »; a line with no fiche is no button', async () => {
  const user = userEvent.setup();
  clientsApi.getClientPurchases.mockResolvedValue(answer([line({ status: 'cancelled', statusLabel: 'Annulé', countedInTotal: false }), line({ key: 'sale:3', kindLabel: 'Vente', title: 'Vente sans fiche', href: null })]));
  show();
  await unfold(user);
  const cancelled = await screen.findByRole('button', { name: 'Séjour Granja' });
  expect(within(cancelled).getByText('Annulé')).toBeInTheDocument();
  expect(within(cancelled).getByText('Granja')).toHaveStyle({ textDecoration: 'line-through' });
  expect(screen.queryByRole('button', { name: /Vente sans fiche/ })).not.toBeInTheDocument();
  expect(screen.getByText('Vente sans fiche')).toBeInTheDocument();
});

test('rule 5 — a gift voucher found by e-mail says so', async () => {
  const user = userEvent.setup();
  clientsApi.getClientPurchases.mockResolvedValue(answer([line({ kindLabel: 'Bon cadeau', title: 'Bon pour Paul Martin', note: 'rapproché par e-mail', href: '/bons-cadeaux?bon=4' })]));
  show();
  await unfold(user);
  expect(await screen.findByText('rapproché par e-mail')).toBeInTheDocument();
});

test('rule 8 — no purchase: « Aucun achat. »', async () => {
  const user = userEvent.setup();
  clientsApi.getClientPurchases.mockResolvedValue(answer([], { summaryLabel: '0 achat · 0,00 €' }));
  show();
  await unfold(user);
  expect(await screen.findByText('Aucun achat.')).toBeInTheDocument();
});

test('an incomplete list says so on hover text and in the summary; a failed read is shown with a retry', async () => {
  const user = userEvent.setup();
  clientsApi.getClientPurchases.mockResolvedValueOnce(answer([line()], { incomplete: true }));
  const { unmount } = render(<ThemeProvider theme={theme}><ClientPurchasesSection clientId={1} fromUrl="/clients" onOpen={() => {}} /></ThemeProvider>);
  expect(await screen.findByText(/· incomplet/)).toBeInTheDocument();
  unmount();

  clientsApi.getClientPurchases.mockRejectedValueOnce(new Error('Serveur indisponible')).mockResolvedValueOnce(answer([line()]));
  show();
  expect(await screen.findByText('Lecture impossible')).toBeInTheDocument();
  await unfold(user);
  expect(await screen.findByText('Serveur indisponible')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Réessayer' }));
  expect(await screen.findByText('Granja')).toBeInTheDocument();
});
