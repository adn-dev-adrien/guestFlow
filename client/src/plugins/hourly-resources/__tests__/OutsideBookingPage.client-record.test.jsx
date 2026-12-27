// specs/resources/outside-booking-client-record.md rules 5-10 — the « Client » card of a session is the stay's: no visitor dialog, the language and origin badges, « Hors séjour »,
// « E-mail manquant » when the client has no e-mail (the dialog then opens on the e-mail field), and the server's refusal about the client said on the card.
import React from 'react';
import { vi } from 'vitest';
import { screen, waitFor, fireEvent, within } from '@testing-library/react';
import {
  apiMock, FICHE, CLIENT, resetApi, renderFiche, ficheShown, mockMatchMedia,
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
const URL = `/passages/12?from=${encodeURIComponent(FROM)}`;

beforeEach(() => { resetApi(); mockMatchMedia(); });
afterEach(() => { delete window.matchMedia; });

async function opened(fiche = FICHE) {
  apiMock.getResourceBookingFiche.mockResolvedValue({ fiche });
  renderFiche(OutsideBookingPage, URL);
  await ficheShown();
  await screen.findByRole('button', { name: 'Changer le client' }, { timeout: 5000 });
}

test('rule 5 — the card is the stay\'s: the name chip, « Changer le client », « Nouveau client »; no visitor dialog exists', async () => {
  await opened();
  expect(screen.getByRole('button', { name: /Claire Martin/ })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Changer le client' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Nouveau client' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Claire Martin/ }));
  expect(await screen.findByText('Modifier la fiche client')).toBeInTheDocument();
  expect(screen.queryByLabelText('Nom du client *')).toBeNull();
});

test('rule 6 — the badges: the client\'s language, the origin the server says, « Hors séjour »; the phone is not on the card', async () => {
  apiMock.getClient.mockResolvedValue({ ...CLIENT, emailLanguage: 'en' });
  await opened({ ...FICHE, client: { ...FICHE.client, originLabel: 'Site internet', language: 'en' } });
  await screen.findByText('EN');
  expect(screen.getByText('Site internet')).toBeInTheDocument();
  expect(screen.getByText('Hors séjour')).toBeInTheDocument();
  expect(screen.queryByText('0600000000')).toBeNull();
  expect(screen.queryByText('E-mail manquant')).toBeNull();
});

test('rule 6 — a session typed on the fiche has no origin badge', async () => {
  await opened();
  await screen.findByText('FR');
  expect(screen.queryByText('Site internet')).toBeNull();
  expect(screen.queryByText('Mon bain')).toBeNull();
});

test('rule 8 — a client without e-mail says « E-mail manquant » and the dialog opens on the e-mail field, which is required', async () => {
  apiMock.getClient.mockResolvedValue({ ...CLIENT, email: '' });
  await opened();
  expect(await screen.findByText('E-mail manquant')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Claire Martin/ }));
  const email = await screen.findByLabelText(/^E-mail \*/);
  expect(email).toHaveFocus();
  expect(screen.getByText('Obligatoire pour une séance hors séjour')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeDisabled();
});

test('rule 7 — typing the e-mail enables « Enregistrer », writes the record and removes the warning', async () => {
  apiMock.getClient.mockResolvedValue({ ...CLIENT, email: '' });
  apiMock.updateClient.mockResolvedValue({ ...CLIENT, email: 'claire@example.test' });
  await opened();
  fireEvent.click(await screen.findByRole('button', { name: /Claire Martin/ }));
  fireEvent.change(await screen.findByLabelText(/^E-mail \*/), { target: { value: 'claire@example.test' } });
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(apiMock.updateClient).toHaveBeenCalledWith(5, expect.objectContaining({ email: 'claire@example.test' })));
  await waitFor(() => expect(screen.queryByText('E-mail manquant')).toBeNull());
});

test('rule 3 — the server\'s refusal about the e-mail is said on the Client card, not above the page', async () => {
  apiMock.updateResourceBooking.mockRejectedValue(Object.assign(new Error('Ajoutez l\'e-mail du client : il est obligatoire pour une séance hors séjour.'), { code: 'CLIENT_EMAIL_REQUIRED' }));
  await opened();
  fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'Une note' } });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeEnabled(), { timeout: 4000 });
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  const alert = await screen.findByText(/Ajoutez l'e-mail du client/, {}, { timeout: 4000 });
  expect(alert.closest('[role="alert"]')).not.toBeNull();
  expect(within(screen.getByText('Client').closest('.MuiCard-root')).getByText(/Ajoutez l'e-mail du client/)).toBeInTheDocument();
});

test('rule 10 — the page bar reads the client\'s « Prénom Nom »', async () => {
  await opened();
  expect(screen.getAllByText('Claire Martin').length).toBeGreaterThan(0);
});

test('rule 9 — a client made on a session to create waits for the save: nothing is written until « Enregistrer »', async () => {
  apiMock.getResourceForNewBooking.mockResolvedValue({ resource: { id: 3, name: 'Bain nordique', openTime: '10:00', closeTime: '21:00', slotMinutes: 60, minimumUsageMinutes: 60, capacity: 6, equipment: null } });
  renderFiche(OutsideBookingPage, `/passages/nouveau?resource=3&date=2099-03-04&time=18:00&from=${encodeURIComponent(FROM)}`);
  await screen.findByText('Nouvelle séance', {}, { timeout: 5000 });
  fireEvent.click(screen.getByRole('button', { name: 'Nouveau client' }));
  fireEvent.change(await screen.findByLabelText(/^Nom/), { target: { value: 'Test' } });
  fireEvent.change(screen.getByLabelText(/^Prénom/), { target: { value: 'Visiteur' } });
  expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/^E-mail \*/), { target: { value: 'visiteur@example.test' } });
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(screen.queryByLabelText(/^Prénom/)).toBeNull());
  expect(apiMock.createClient).not.toHaveBeenCalled();
  expect(screen.getAllByText(/Visiteur Test/).length).toBeGreaterThan(0);
});

const OTHER = {
  id: 9, firstName: 'Paul', lastName: 'Sansmail', email: '', phone: '', emailLanguage: 'en',
};
const pickOption = (id, firstName, lastName) => ({ id, firstName, lastName, groupLabel: 'Récents', detail: '', searchText: `${firstName} ${lastName}`.toLowerCase() });

async function pickOther() {
  apiMock.getClientPicker.mockResolvedValue({ options: [pickOption(9, 'Paul', 'Sansmail')] });
  await opened();
  fireEvent.click(screen.getByRole('button', { name: 'Changer le client' }));
  fireEvent.mouseDown(await screen.findByLabelText('Rechercher un client'));
  fireEvent.click(await screen.findByText('Paul Sansmail'));
}

test('rule 8 — picking a client without an e-mail opens his dialog at once, on the e-mail field', async () => {
  apiMock.getClient.mockImplementation(async (id) => (id === 9 ? OTHER : CLIENT));
  await pickOther();
  const email = await screen.findByLabelText(/^E-mail \*/, {}, { timeout: 4000 });
  expect(email).toHaveFocus();
  expect(screen.getByText('Modifier la fiche client')).toBeInTheDocument();
});

test('rule 8 — picking a client who has an e-mail opens nothing', async () => {
  apiMock.getClient.mockImplementation(async (id) => (id === 9 ? { ...OTHER, email: 'paul@example.test' } : CLIENT));
  await pickOther();
  await waitFor(() => expect(apiMock.getClient).toHaveBeenCalledWith(9));
  expect(screen.queryByText('Modifier la fiche client')).toBeNull();
});

test('rule 6 — the previous client\'s badges do not stay on the card while the new client\'s record is fetched', async () => {
  let release;
  apiMock.getClient.mockImplementation((id) => (id === 9 ? new Promise((resolve) => { release = () => resolve({ ...OTHER, email: 'paul@example.test' }); }) : Promise.resolve({ ...CLIENT, emailLanguage: 'en' })));
  await pickOther();
  await waitFor(() => expect(screen.getAllByText('Paul Sansmail').length).toBeGreaterThan(0));
  expect(screen.queryByText('EN')).toBeNull();
  release();
  expect(await screen.findByText('EN')).toBeInTheDocument();
});
