// specs/payments/fiche-payment-coverage.md rules 4, 7-9, 11 — the session fiche's summary shows what paid each line and the payments as chips while the fiche is as stored; the moment it
// is edited (dirty) the coverage and the chips are gone, as « Déjà payé » is.
import React from 'react';
import { vi } from 'vitest';
import { screen, waitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  apiMock, resetApi, renderFiche, ficheShown, mockMatchMedia, FICHE, SUMMARY, PRICE,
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

const voucher = { paymentKey: 'standalone-payment:1', label: 'Bon BN-2412', paidAt: '2099-03-02', amountCents: 4500 };
const card = { paymentKey: 'standalone-payment:2', label: 'CB', paidAt: '2099-03-04', amountCents: 400 };
const coverage = (lineId, state, settledCents, totalCents, payments) => ({
  lineId, state, settledCents, totalCents, payments,
});
const THE = coverage(7, 'paid', 400, 400, [card]);
const PAID = {
  ...SUMMARY,
  totalCents: 4900,
  paidCents: 4900,
  remainingCents: 0,
  session: { ...SUMMARY.session, totalCents: 4500, brutCents: 4500, status: 'paid', settledCents: 4500, coverage: coverage(1, 'paid', 4500, 4500, [voucher]) },
  options: [{
    lineId: 7, articleRef: 'option:7', label: 'Thé', quantity: 1, totalCents: 400, catalogueCents: 400, offered: false, status: 'paid', coverage: THE,
  }],
  buckets: [{
    key: 'seance', label: 'Séance', group: 'Séance', totalCents: 4900, paidCents: 4900, remainingCents: 0, adjusted: false, overrideCents: null, autoCents: 4900,
    lines: [{ lineId: 7, ref: 'line:7', label: 'Thé', quantity: 1, totalCents: 400, offered: false, status: 'paid', settledCents: 400, coverage: THE }],
  }],
  payments: [{ ...voucher, lineIds: [1] }, { ...card, lineIds: [7] }],
};
const STORED = { ...FICHE, booking: { ...FICHE.booking, paid: true, cardState: { state: 'paid', label: 'Payé', remainingCents: 0 } }, summary: PAID };

async function open() {
  apiMock.getResourceBookingFiche.mockResolvedValue({ fiche: STORED });
  renderFiche(OutsideBookingPage, `/passages/12?from=${encodeURIComponent('/planning')}`);
  await ficheShown();
}
const summaryCard = () => screen.getByText('Résumé tarifaire').closest('.MuiCard-root');

test('rules 7-8 — the fiche as stored: the session is paid by the voucher, the tea by the card, each named under its line', async () => {
  await open();
  const sum = within(summaryCard());
  expect(sum.getByText('Bon BN-2412 · 02/03').closest('[data-coverage]')).toHaveAttribute('data-coverage', 'paid');
  expect(sum.getByText('CB · 04/03').closest('[data-coverage]')).toHaveAttribute('data-coverage', 'paid');
});

test('rule 9 — the payments are chips under « Reste à payer »; the card chip picks the tea and mutes the session', async () => {
  await open();
  const sum = within(summaryCard());
  expect(sum.getByText('Reste à payer')).toBeInTheDocument();
  await userEvent.click(sum.getByRole('button', { name: /^CB · 04\/03/ }));
  expect(sum.getByText('Bon BN-2412 · 02/03').closest('[data-coverage]')).toHaveStyle({ opacity: '0.45' });
  expect(sum.getAllByText('CB · 04/03')[0].closest('[data-coverage]')).toHaveAttribute('data-picked', 'true');
});

test('rule 11 — a fiche being edited shows no coverage and no chips', async () => {
  apiMock.previewResourceBooking.mockResolvedValue(PRICE(60));
  await open();
  fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'modifié' } });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeEnabled());
  const sum = within(summaryCard());
  expect(sum.queryByRole('button', { name: /^CB · 04\/03/ })).toBeNull();
  expect(summaryCard().querySelector('[data-coverage]')).toBeNull();
  expect(sum.queryByText('Déjà payé')).toBeNull();
});

test('rule 4 — a session with no payment has green nowhere and no chips', async () => {
  apiMock.getResourceBookingFiche.mockResolvedValue({ fiche: { ...FICHE, summary: { ...SUMMARY, payments: [], session: { ...SUMMARY.session, coverage: coverage(1, 'none', 0, 6000, []) } } } });
  renderFiche(OutsideBookingPage, '/passages/12?from=%2Fplanning');
  await ficheShown();
  expect(summaryCard().querySelector('[data-coverage="paid"]')).toBeNull();
  expect(within(summaryCard()).queryByText('Paiements')).toBeNull();
});
