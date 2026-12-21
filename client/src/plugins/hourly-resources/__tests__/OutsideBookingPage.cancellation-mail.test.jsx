// specs/emails/stay-confirmation-calendar-invitation.md rules 10-11 — « Supprimer » on a session fiche: the « Prévenir le client par e-mail » box is shown only when the server offers the notice,
// is unticked each time the dialog opens, sends `notifyClient` as ticked, and a mail that did not leave is told after the deletion.
import React from 'react';
import { vi } from 'vitest';
import { screen, waitFor, fireEvent, within } from '@testing-library/react';
import {
  apiMock, FICHE, resetApi, renderFiche, ficheShown, mockMatchMedia,
} from './outsideBookingFixtures';

const apiDomains = await vi.hoisted(async () => (await import('../../../__tests__/apiDomainMocks')).apiDomainMocks(async () => ({ __esModule: true, default: (await import('./outsideBookingFixtures')).apiMock })));
vi.mock('../../../services/settingsApi', () => apiDomains.settings());
vi.mock('../../../services/clientsApi', () => apiDomains.clients());
vi.mock('../../../services/catalogueApi', () => apiDomains.catalogue());
vi.mock('../../../services/pricingApi', () => apiDomains.pricing());
vi.mock('../../../services/reservationsApi', () => apiDomains.reservations());
vi.mock('../../../services/paymentsApi', () => apiDomains.payments());
vi.mock('../../../services/financeApi', () => apiDomains.finance());
vi.mock('../../../services/emailsApi', () => apiDomains.emails());
vi.mock('../../../services/devisApi', () => apiDomains.devis());
vi.mock('../../../services/calendarApi', () => apiDomains.calendar());
vi.mock('../../../services/dashboardApi', () => apiDomains.dashboard());
vi.mock('../../../services/pluginsApi', () => apiDomains.plugins());
vi.mock('../../../hooks/useAuth', () => ({ __esModule: true, useAuth: () => ({ user: { roles: ['admin'], enabledPlugins: [] } }) }));
vi.mock('../ResourceArrivalDialog', () => ({ default: () => null }));

import OutsideBookingPage from '../OutsideBookingPage';

const FROM = '/resource-planning?resource=3&week=2099-03-02';
const url = `/passages/12?from=${encodeURIComponent(FROM)}`;
const where = () => screen.getByTestId('where').textContent;
const BOX = { name: 'Prévenir le client par e-mail' };

const ficheWith = (cancellationMail) => ({ fiche: { ...FICHE, booking: { ...FICHE.booking, cancellationMail } } });

beforeEach(() => { resetApi(); mockMatchMedia(); });
afterEach(() => { delete window.matchMedia; });

async function openDelete() {
  await ficheShown();
  await waitFor(() => expect(apiMock.previewResourceBooking).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button', { name: 'Supprimer' }));
  return screen.findByRole('dialog');
}
const confirmDelete = (dialog) => fireEvent.click(within(dialog).getByRole('button', { name: 'Supprimer' }));

test('rule 10 — the box is shown unticked, with the client\'s address, when the server offers the notice', async () => {
  apiMock.getResourceBookingFiche.mockResolvedValue(ficheWith({ offered: true, to: 'claire.martin@example.test' }));
  renderFiche(OutsideBookingPage, url);
  const dialog = await openDelete();
  const box = within(dialog).getByRole('checkbox', BOX);
  expect(box).not.toBeChecked();
  expect(within(dialog).getByText('claire.martin@example.test')).toBeInTheDocument();
});

test('rule 10 — no confirmation sent, or no address: no box, and the deletion sends notifyClient false', async () => {
  apiMock.getResourceBookingFiche.mockResolvedValue(ficheWith({ offered: false, to: '' }));
  apiMock.deleteResourceBooking.mockResolvedValue({ ok: true, mail: { sent: false } });
  renderFiche(OutsideBookingPage, url);
  const dialog = await openDelete();
  expect(within(dialog).queryByRole('checkbox', BOX)).toBeNull();
  confirmDelete(dialog);
  await waitFor(() => expect(apiMock.deleteResourceBooking).toHaveBeenCalledWith(12, { notifyClient: false }));
  await waitFor(() => expect(where()).toBe(FROM));
});

test('rule 10 — ticked: notifyClient true is sent, then the fiche returns to its origin', async () => {
  apiMock.getResourceBookingFiche.mockResolvedValue(ficheWith({ offered: true, to: 'claire.martin@example.test' }));
  apiMock.deleteResourceBooking.mockResolvedValue({ ok: true, mail: { sent: true } });
  renderFiche(OutsideBookingPage, url);
  const dialog = await openDelete();
  fireEvent.click(within(dialog).getByRole('checkbox', BOX));
  expect(within(dialog).getByRole('checkbox', BOX)).toBeChecked();
  confirmDelete(dialog);
  await waitFor(() => expect(apiMock.deleteResourceBooking).toHaveBeenCalledWith(12, { notifyClient: true }));
  expect(await screen.findByText('Séance supprimée.')).toBeInTheDocument();
  await waitFor(() => expect(where()).toBe(FROM));
});

test('rule 11 — left unticked, nothing is asked of the mail', async () => {
  apiMock.getResourceBookingFiche.mockResolvedValue(ficheWith({ offered: true, to: 'claire.martin@example.test' }));
  apiMock.deleteResourceBooking.mockResolvedValue({ ok: true, mail: { sent: false } });
  renderFiche(OutsideBookingPage, url);
  confirmDelete(await openDelete());
  await waitFor(() => expect(apiMock.deleteResourceBooking).toHaveBeenCalledWith(12, { notifyClient: false }));
});

test('rule 10 — the box is unticked again each time the dialog opens', async () => {
  apiMock.getResourceBookingFiche.mockResolvedValue(ficheWith({ offered: true, to: 'claire.martin@example.test' }));
  renderFiche(OutsideBookingPage, url);
  const dialog = await openDelete();
  fireEvent.click(within(dialog).getByRole('checkbox', BOX));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Annuler' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  const again = await (async () => { fireEvent.click(screen.getByRole('button', { name: 'Supprimer' })); return screen.findByRole('dialog'); })();
  expect(within(again).getByRole('checkbox', BOX)).not.toBeChecked();
});

test('rule 10 — a mail that did not leave is told: the deletion stands, the warning is shown', async () => {
  apiMock.getResourceBookingFiche.mockResolvedValue(ficheWith({ offered: true, to: 'claire.martin@example.test' }));
  apiMock.deleteResourceBooking.mockResolvedValue({ ok: true, mail: { sent: false, warning: 'Séance supprimée, mais l’e-mail n’est pas parti.' } });
  renderFiche(OutsideBookingPage, url);
  const dialog = await openDelete();
  fireEvent.click(within(dialog).getByRole('checkbox', BOX));
  confirmDelete(dialog);
  expect(await screen.findByText('Séance supprimée, mais l’e-mail n’est pas parti.')).toBeInTheDocument();
  await waitFor(() => expect(where()).toBe(FROM));
});
