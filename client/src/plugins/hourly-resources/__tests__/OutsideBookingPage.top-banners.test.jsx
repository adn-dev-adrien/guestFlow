// specs/payments/fiche-payment-coverage.md rules 1-3 — the top of the session fiche no longer says « Client absent », « Encaissé : … » nor « Facturée, donc à annuler… »: an invoiced booking
// has a « Facturée » badge in the bar (the invoice number in its tooltip), and the « Retirer le paiement » of a payment taken on the booking sits in the Finance card.
import React from 'react';
import { vi } from 'vitest';
import { screen, waitFor, within, fireEvent } from '@testing-library/react';
import {
  apiMock, resetApi, renderFiche, ficheShown, mockMatchMedia, FICHE,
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

const PAYMENT = {
  paidAt: '2099-03-04', label: 'CB', onTheBooks: true, hasCard: true, internalCents: 0, tenders: [{ method: 'card', amountCents: 6000 }],
};
const paid = { paid: true, payment: PAYMENT, totalPrice: 60, cardState: { state: 'paid', label: 'Payé', remainingCents: 0 } };
const invoiced = {
  ...paid, frozen: true, invoiceReady: true, invoice: { number: 'F-2026-0042', issuedAt: '2099-03-04', cancelled: false, markedPaid: true, attachment: { state: null, attempts: 0, error: null } },
};
const ON_BOOKING = [{ paymentKey: 'booking', label: 'CB', paidAt: '2099-03-04', amountCents: 6000, lineIds: [1] }];
const with_ = (booking, payments = ON_BOOKING) => ({ ...FICHE, booking: { ...FICHE.booking, ...booking }, summary: { ...FICHE.summary, payments } });

async function open(booking) {
  apiMock.getResourceBookingFiche.mockResolvedValue({ fiche: with_(booking) });
  renderFiche(OutsideBookingPage, `/passages/12?from=${encodeURIComponent('/planning')}`);
  await ficheShown();
}

// The Finance card's invoice block says « Facturée, donc à annuler… » itself (the line the banner repeated): what must be gone is the copy outside that card.
const GONE = [/Facturée, donc à annuler/, /Encaissé :/, /Client absent : la visite/];
const outsideFinance = (text) => screen.queryAllByText(text).filter((el) => !el.closest('[data-testid="card-finance"]'));

test('rule 1 — an invoiced and paid booking: none of the three banners is at the top', async () => {
  await open(invoiced);
  GONE.forEach((text) => expect(outsideFinance(text)).toEqual([]));
});

test('rule 1 — a client who did not show: no banner, the bar says « Absent »', async () => {
  await open({ noShow: true, cardState: { state: 'absent', label: 'Absent', remainingCents: 0 } });
  expect(screen.queryByText(/Client absent : la visite/)).toBeNull();
  expect(screen.getByText('Absent')).toBeInTheDocument();
});

test('rule 2 — an invoiced booking has a « Facturée » badge whose tooltip names the invoice', async () => {
  await open(invoiced);
  const badge = screen.getByRole('note', { name: 'Facture F-2026-0042 · à annuler dans Qonto pour modifier la séance' });
  expect(within(badge).getByText('Facturée')).toBeInTheDocument();
});

test('rule 2 — without an invoice number the tooltip is « Facturée · à annuler… »', async () => {
  await open({ ...invoiced, invoice: { ...invoiced.invoice, number: null } });
  expect(screen.getByRole('note', { name: 'Facturée · à annuler dans Qonto pour modifier la séance' })).toBeInTheDocument();
});

test('rule 2 — a booking not invoiced, or whose invoice was cancelled, has no « Facturée » badge', async () => {
  await open({ ...paid, frozen: false, invoice: { ...invoiced.invoice, cancelled: true } });
  expect(screen.queryByText('Facturée')).toBeNull();
});

test('rule 3 — « Retirer le paiement » of a payment taken on the booking is in the Finance card, on that payment, with its confirmation', async () => {
  apiMock.clearResourceBookingPayment.mockResolvedValue({ ok: true });
  await open(paid);
  const row = within(screen.getByTestId('card-finance')).getByTestId('legacy-payment');
  expect(row.textContent).toContain('CB · 04/03 · 60,00');
  fireEvent.click(within(row).getByRole('button', { name: 'Retirer le paiement' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Retirer' }));
  await waitFor(() => expect(apiMock.clearResourceBookingPayment).toHaveBeenCalledWith(12));
});

test('rule 3 — an invoiced booking cannot take its payment back: the row stays, the action does not', async () => {
  await open(invoiced);
  const row = within(screen.getByTestId('card-finance')).getByTestId('legacy-payment');
  expect(within(row).queryByRole('button', { name: 'Retirer le paiement' })).toBeNull();
});

test('rule 3 — a payment of the sale is not the booking\'s: no such row', async () => {
  apiMock.getResourceBookingFiche.mockResolvedValue({ fiche: with_(paid, [{ ...ON_BOOKING[0], paymentKey: 'standalone-payment:3' }]) });
  renderFiche(OutsideBookingPage, `/passages/12?from=${encodeURIComponent('/planning')}`);
  await ficheShown();
  expect(screen.queryByTestId('legacy-payment')).toBeNull();
});

test('rule 3 — no payment on the booking, no such row', async () => {
  await open({});
  expect(screen.queryByTestId('legacy-payment')).toBeNull();
});
