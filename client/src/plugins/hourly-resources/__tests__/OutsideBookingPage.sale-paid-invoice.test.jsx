// specs/payments/fiche-payment-coverage.md rule 3 — a session paid through its sale document (no `booking` entry in the summary's payments) still offers « Créer la facture »;
// only « Retirer le paiement » is reserved to a payment taken on the booking itself.
import React from 'react';
import { vi } from 'vitest';
import { screen } from '@testing-library/react';
import {
  apiMock, resetApi, renderFiche, ficheShown, mockMatchMedia, FICHE, SUMMARY,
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

const salePaid = (invoice) => ({
  ...FICHE,
  booking: {
    ...FICHE.booking,
    paid: true,
    invoiceReady: true,
    invoice,
    payment: { onTheBooks: true, label: 'CB', paidAt: '2099-03-04' },
    cardState: { state: 'paid', label: 'Payé', remainingCents: 0 },
  },
  summary: { ...SUMMARY, payments: [{ paymentKey: 'standalone-payment:2', label: 'CB', paidAt: '2099-03-04', amountCents: 6000, lineIds: [1] }] },
});

async function open(fiche) {
  apiMock.getResourceBookingFiche.mockResolvedValue({ fiche });
  renderFiche(OutsideBookingPage, `/passages/12?from=${encodeURIComponent('/planning')}`);
  await ficheShown();
}

test('a session paid by its sale and not invoiced offers « Créer la facture »', async () => {
  await open(salePaid(null));
  expect(await screen.findByRole('button', { name: 'Créer la facture' })).toBeInTheDocument();
  expect(screen.queryByText('La facture se propose une fois le paiement saisi.')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Retirer le paiement' })).toBeNull();
});

test('a session paid by its sale whose invoice was cancelled offers « Créer la facture » again', async () => {
  await open(salePaid({ number: 'F-1', cancelled: true }));
  expect(await screen.findByRole('button', { name: 'Créer la facture' })).toBeInTheDocument();
  expect(screen.queryByText('La facture se propose une fois le paiement saisi.')).toBeNull();
});
