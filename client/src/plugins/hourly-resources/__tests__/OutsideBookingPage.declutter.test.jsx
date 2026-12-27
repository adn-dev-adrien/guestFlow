// specs/resources/outside-booking-fiche-page.md rule 46 (loop dec3 hourly-gift-7) — the session fiche takes the stay fiche's declutter: the price tiles fold under « Ajuster le prix »,
// « Ventes de la séance » is one line per sale with « Détail », the summary no longer repeats what Finance says, a locked session reads as text.
import React from 'react';
import { vi } from 'vitest';
import { screen, fireEvent, within } from '@testing-library/react';
import {
  FICHE, SUMMARY, apiMock, resetApi, renderFiche, ficheShown, mockMatchMedia,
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

beforeEach(() => { resetApi(); mockMatchMedia(); });
afterEach(() => { delete window.matchMedia; });

const LINE = {
  ref: 'line:1', label: 'Séance', quantity: 1, totalCents: 5000, status: 'paid', statusLabel: 'Payée', paidBy: [{ kind: 'payment', label: 'CB' }], notTaken: false,
};
async function open(fiche = FICHE) {
  apiMock.getResourceBookingFiche.mockResolvedValue({ fiche });
  renderFiche(OutsideBookingPage, '/passages/12?from=%2Fplanning');
  await ficheShown();
}

test('(a) the price tiles are behind « Ajuster le prix »', async () => {
  await open();
  expect(screen.queryByText('Prix séance brut')).toBeNull();
  expect(screen.queryByText('Tarif calculé par le serveur')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Ajuster le prix' }));
  expect(screen.getByText('Prix séance brut')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Replier' })).toBeInTheDocument();
});

test('(a) an adjusted price stays in plain text while folded', async () => {
  await open({ ...FICHE, summary: { ...SUMMARY, session: { ...SUMMARY.session, adjusted: true, adjustCents: 5000, totalCents: 5000 } } });
  expect(screen.getByText(/Prix séance ajusté : 50,00/)).toBeInTheDocument();
  expect(screen.queryByText('Prix séance brut')).toBeNull();
});

test('(b) « Ventes de la séance » is one line per sale; « Détail » names what paid it', async () => {
  await open({ ...FICHE, lines: [LINE] });
  const box = within(screen.getByRole('region', { name: 'Ventes de la séance' }));
  expect(box.getByText(/Séance ·/)).toBeInTheDocument();
  expect(box.getByText('Payée')).toBeInTheDocument();
  expect(box.queryByText('Réglé par CB')).toBeNull();
  fireEvent.click(box.getByRole('button', { name: 'Détail' }));
  expect(box.getByText('Réglé par CB')).toBeInTheDocument();
});

test('(c) the summary no longer says « Déjà payé », « Reste à payer » nor the payments', async () => {
  await open({ ...FICHE, summary: { ...SUMMARY, paidCents: 6000, remainingCents: 0, payments: [{ paymentKey: 'p:1', label: 'CB', paidAt: '2099-03-04', amountCents: 6000, lineIds: [1] }] } });
  const summary = within(screen.getByText('Résumé tarifaire').closest('.MuiCard-root'));
  expect(summary.queryByText('Déjà payé')).toBeNull();
  expect(summary.queryByText('Reste à payer')).toBeNull();
  expect(summary.queryByText('Paiements')).toBeNull();
});

test('(d) a locked session reads as text, not as greyed fields', async () => {
  await open({ ...FICHE, booking: { ...FICHE.booking, frozen: true, paid: true } });
  const card = within(screen.getByTestId('card-seance'));
  expect(card.queryByRole('combobox')).toBeNull();
  expect(card.queryByRole('textbox')).toBeNull();
  expect(card.getByText('18:00 → 19:00')).toBeInTheDocument();
  expect(card.getByText('Bain nordique')).toBeInTheDocument();
});

test('a session still editable keeps its fields', async () => {
  await open();
  expect(within(screen.getByTestId('card-seance')).getAllByRole('combobox').length).toBeGreaterThan(0);
});
