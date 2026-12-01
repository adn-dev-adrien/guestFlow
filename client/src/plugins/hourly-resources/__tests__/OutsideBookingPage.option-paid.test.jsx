// specs/resources/outside-booking-fiche-page.md rule 26 — a paid option whose quantity is changed from the fiche is refused by the server with `OPTION_PAID`: the page says the reason and
// never asks to « confirm the refund » (that question is `LINE_PAID`'s, and confirming would only be refused again).
import React from 'react';
import { vi } from 'vitest';
import { screen, waitFor, fireEvent } from '@testing-library/react';
import { apiMock, resetApi, renderFiche, mockMatchMedia } from './outsideBookingFixtures';

vi.mock('../../../api', async () => ({ __esModule: true, default: (await import('./outsideBookingFixtures')).apiMock }));
vi.mock('../../../hooks/useAuth', () => ({ __esModule: true, useAuth: () => ({ user: { roles: ['admin'], enabledPlugins: [] } }) }));
vi.mock('../ResourceArrivalDialog', () => ({ default: () => null }));

import OutsideBookingPage from '../OutsideBookingPage';

beforeEach(() => { resetApi(); mockMatchMedia(); });
afterEach(() => { delete window.matchMedia; });

const refusal = (code, message) => Object.assign(new Error(message), { code });

async function saveTea() {
  renderFiche(OutsideBookingPage, `/passages/12?from=${encodeURIComponent('/planning')}`);
  await screen.findByText('Modifier la séance', {}, { timeout: 5000 });
  fireEvent.click(screen.getByRole('switch', { name: 'Thé' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
}

test('OPTION_PAID — the reason is shown, no refund question is asked, the sale is written once', async () => {
  apiMock.writeResourceVisitSale.mockRejectedValue(refusal('OPTION_PAID', 'Option déjà réglée : une quantité plus basse se règle depuis le mini SAS (remboursement), pas depuis la fiche.'));
  await saveTea();
  expect(await screen.findByText(/se règle depuis le mini SAS/)).toBeInTheDocument();
  expect(screen.queryByText(/Enregistrer quand même/)).toBeNull();
  expect(apiMock.writeResourceVisitSale).toHaveBeenCalledTimes(1);
});

test('LINE_PAID — still asks to confirm the refund', async () => {
  apiMock.writeResourceVisitSale.mockRejectedValueOnce(refusal('LINE_PAID', 'Ligne payée : remboursement à confirmer.'));
  await saveTea();
  expect(await screen.findByText(/Enregistrer quand même/)).toBeInTheDocument();
});
