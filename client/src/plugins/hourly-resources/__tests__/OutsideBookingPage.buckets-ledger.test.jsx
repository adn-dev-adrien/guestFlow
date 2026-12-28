// specs/resources/outside-booking-fiche-page.md rules 36-37 — the Finance ledger has one row per bucket (Séance, Complément d'arrivée, Complément de fin de séance), each with its own
// « Montant ajusté » pencil writing `ledger.<key>`; a payment received is told on the row it settled (payment-row-status); the summary groups the lines by moment.
import React from 'react';
import { vi } from 'vitest';
import { screen, waitFor, fireEvent, within } from '@testing-library/react';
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

const bucket = (key, label, group, cents, extra = {}) => ({
  key, label, group, lines: [{ lineId: key === 'end' ? 3 : key === 'arrival' ? 2 : 1, label: key === 'seance' ? 'Séance' : 'Thé', quantity: 1, totalCents: cents, offered: false, status: 'due', settledCents: 0 }],
  totalCents: cents, paidCents: 0, remainingCents: cents, adjusted: false, overrideCents: null, autoCents: cents, ...extra,
});
const row = (key, label, cents, stateLabel, extra = {}) => ({
  key, label, amount: cents / 100, amountCents: cents, paidCents: 0, remainingCents: cents, state: 'due', tone: 'due', stateLabel,
  action: { kind: 'mark', label: 'Encaisser', dateLabel: 'Perçu le', split: { dueCents: cents, methods: [{ value: 'card', label: 'CB' }] } },
  amountEdit: {
    editable: true, mode: 'price', min: 0, max: null, reason: null, adjusted: false, autoCents: cents, paidCents: 0, help: `Calcul auto (${String(cents / 100).replace('.', ',')},00 €)`, ...(extra.amountEdit || {}),
  },
  detail: null,
});

const BUCKETS = [bucket('seance', 'Séance', 'Séance', 6000), bucket('arrival', 'Complément d’arrivée', 'À l’arrivée', 400), bucket('end', 'Complément de fin de séance', 'En fin de séance', 650)];
// A card payment of 60 €, not yet seen on the bank account: the « Séance » row is its row (payment-row-status rules 2, 6).
const PAID_SEANCE = {
  ...row('seance', 'Séance', 6000, 'Perçu le 26/12 · CB — attendu en banque'),
  state: 'paid', tone: 'pending', paidCents: 6000, remainingCents: 0, paymentId: 9, bank: { state: 'awaited', label: 'attendu en banque' },
  action: { kind: 'modify', label: 'Modifier' },
  split: { methods: [{ value: 'card', label: 'CB' }], settlements: [{ id: 9, paidDate: '2026-12-26' /* date-literal-ok: a label fixture, never compared with today */, label: 'Perçu le 26/12', lines: [{ label: 'CB 60,00 €' }], shortfall: null, edit: null }], remainders: [], overpaid: [] },
};
const WITH_BUCKETS = {
  ...FICHE,
  booking: { ...FICHE.booking, arrivalSasDone: true },
  summary: { ...SUMMARY, totalCents: 7050, remainingCents: 7050, buckets: BUCKETS },
  ledger: {
    rows: [row('seance', 'Séance', 6000, 'À payer à l’arrivée'), row('arrival', 'Complément d’arrivée', 400, 'À payer à l’arrivée'), row('end', 'Complément de fin de séance', 650, 'À payer en fin de séance')],
    remaining: { label: 'Reste à percevoir', amount: 70.5, tone: 'due', settled: false },
  },
};
const PAID = { ...WITH_BUCKETS, ledger: { ...WITH_BUCKETS.ledger, rows: [PAID_SEANCE, ...WITH_BUCKETS.ledger.rows.slice(1)], remaining: { label: 'Reste à percevoir', amount: 10.5, tone: 'due', settled: false } } };

async function open(fiche = WITH_BUCKETS) {
  apiMock.getResourceBookingFiche.mockResolvedValue({ fiche });
  renderFiche(OutsideBookingPage, `/passages/12?from=${encodeURIComponent('/planning')}`);
  await ficheShown();
  return screen.getByTestId('card-finance');
}

test('rule 36 — one ledger row per bucket, each « Encaisser » while owed', async () => {
  const finance = await open();
  const labels = within(finance).getAllByText(/^(Séance|Complément d’arrivée|Complément de fin de séance|Paiement du .*)$/).map((el) => el.textContent);
  expect(labels).toEqual(['Séance', 'Complément d’arrivée', 'Complément de fin de séance']);
  expect(within(finance).getAllByRole('button', { name: /^Encaisser/ })).toHaveLength(3);
});

test('payment-row-status rules 1-2, 6 — a paid bucket is one row carrying its payment and its bank state: no « Paiement du … » row of its own', async () => {
  const finance = await open(PAID);
  expect(within(finance).queryByText(/^Paiement du /)).toBeNull();
  expect(finance.querySelectorAll('[data-row]')).toHaveLength(3);
  expect(within(finance).getByText('Perçu le 26/12 · CB — attendu en banque')).toBeInTheDocument();
  expect(within(finance).queryByText('À rapprocher')).toBeNull();
  expect(within(finance).queryByText('Perçu le 26/12')).toBeNull(); // a lone settlement does not repeat the badge's date
});

test('rule 37 — the pencil of the arrival row freezes that bucket only: the sale write carries `ledger.arrival` in cents', async () => {
  const finance = await open();
  const arrival = finance.querySelector('[data-row="arrival"]');
  fireEvent.click(arrival.querySelector('[data-ledger-amount]'));
  const field = await screen.findByLabelText('Montant ajusté (€)');
  fireEvent.change(field, { target: { value: '3' } });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Valider' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Valider' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(apiMock.writeResourceVisitSale).toHaveBeenCalled());
  expect(apiMock.writeResourceVisitSale.mock.calls[0][1]).toEqual({ ledger: { arrival: 300 } });
});

test('rule 37 — a frozen bucket offers « Calcul auto (…) », which gives it back to the engine (null)', async () => {
  const frozen = {
    ...WITH_BUCKETS,
    ledger: {
      ...WITH_BUCKETS.ledger,
      rows: [WITH_BUCKETS.ledger.rows[0], row('arrival', 'Complément d’arrivée', 300, 'À payer à l’arrivée', { amountEdit: { adjusted: true, autoCents: 400, help: 'Montant figé — l’écart est absorbé par ce complément.' } }), WITH_BUCKETS.ledger.rows[2]],
    },
  };
  const finance = await open(frozen);
  fireEvent.click(finance.querySelector('[data-row="arrival"] [data-ledger-amount]'));
  fireEvent.click(await screen.findByRole('button', { name: 'Calcul auto (4,00 €)' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(apiMock.writeResourceVisitSale).toHaveBeenCalled());
  expect(apiMock.writeResourceVisitSale.mock.calls[0][1]).toEqual({ ledger: { arrival: null } });
});

test('rule 36 — the summary groups the lines by moment, « Séance » first, with the stay’s wording', async () => {
  await open();
  const arrival = screen.getByTestId('summary-group-arrival');
  expect(within(arrival).getByText('À l’arrivée')).toBeInTheDocument();
  expect(within(arrival).getByText('Complément d’arrivée')).toBeInTheDocument();
  const end = screen.getByTestId('summary-group-end');
  expect(within(end).getByText('En fin de séance')).toBeInTheDocument();
  expect(within(end).getByText('Complément de fin de séance')).toBeInTheDocument();
  expect(screen.getAllByText('Séance').length).toBeGreaterThan(0);
});

test('rule 38 — a deferred arrival is one merged « Complément de fin de séance » row, no separate arrival row', async () => {
  const merged = { ...WITH_BUCKETS, ledger: { ...WITH_BUCKETS.ledger, rows: [WITH_BUCKETS.ledger.rows[0], row('end', 'Complément de fin de séance', 1050, 'À payer en fin de séance')] } };
  const finance = await open(merged);
  expect(finance.querySelector('[data-row="arrival"]')).toBeNull();
  expect(within(finance).getAllByText('Complément de fin de séance')).toHaveLength(1);
});
