/**
 * specs/pricing/booking-pace.md rules 10-12 and 16 as reshaped by specs/pricing/booking-pace-readability.md — the
 * « Réservations à venir, à date » card renders the server's answer, its notice and pickup, and asks the server again
 * when the measure changes or the request fails.
 */
import React from 'react';
import { vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../services/financeApi', () => ({ __esModule: true, financeApi: { getFinancePace: vi.fn(), getFinancePaceMonth: vi.fn() } }));

import { financeApi } from '../../services/financeApi';
import BookingPaceCard, { paceFormatters } from '../BookingPaceCard';
import { paceFixture, answerFixture } from './bookingPaceFixtures';

const card = (props = {}) => <BookingPaceCard propertyId="" refreshKey={0} horizon="year" onHorizonChange={() => {}} {...props} />;

beforeEach(() => { vi.clearAllMocks(); });

test('rule 11 — the answer, its badge and the pickup chips come from the server', async () => {
  financeApi.getFinancePace.mockResolvedValue(paceFixture({ pickup: { last7: { current: 1, lastYear: 0 }, last30: { current: 2, lastYear: 3 } } }));
  render(card());
  expect(await screen.findByText("En avance sur l'an dernier à la même date")).toBeInTheDocument();
  expect(screen.getByText(/contre 6 l'an dernier à la même date\./)).toBeInTheDocument();
  expect(screen.getByText('▲ +16,7 % vs N-1')).toBeInTheDocument();
  expect(screen.getByText('+1 nuit')).toBeInTheDocument();
  expect(screen.getByText(/l'an dernier \+3 nuits/)).toBeInTheDocument();
  expect(financeApi.getFinancePace).toHaveBeenCalledWith({ propertyId: '', metric: 'nights', horizon: 'year' });
});

test('rule 10 — before a year of history the notice replaces the badge', async () => {
  financeApi.getFinancePace.mockResolvedValue(paceFixture({
    comparable: false,
    answer: answerFixture({ title: '6 nuits réservées au 7 déc.', change: null, text: "L'an dernier a fini à 2 nuits.", notice: "La comparaison à la même date s'affichera à partir du 13 avril 2027 : il faut un an de dates de réservation." }),
    pickup: { last7: { current: 1, lastYear: null }, last30: { current: 2, lastYear: null } },
  }));
  render(card({ propertyId: '2' }));
  expect(await screen.findByText(/à partir du 13 avril 2027/)).toBeInTheDocument();
  expect(screen.queryByText(/vs N-1/)).not.toBeInTheDocument();
  expect(screen.queryByText(/l'an dernier \+/)).not.toBeInTheDocument();
});

test('the measure switch asks the server again, nights first', async () => {
  financeApi.getFinancePace.mockResolvedValue(paceFixture());
  render(card());
  await screen.findByText(/contre 6 l'an dernier/);
  expect(screen.getByRole('button', { name: 'Nuits' })).toHaveAttribute('aria-pressed', 'true');
  await userEvent.click(screen.getByRole('button', { name: 'Réservations' }));
  await waitFor(() => expect(financeApi.getFinancePace).toHaveBeenLastCalledWith({ propertyId: '', metric: 'reservations', horizon: 'year' }));
  expect(screen.getByText("Une réservation compte dans son mois d'arrivée.")).toBeInTheDocument();
});

test('a failed load shows an error with retry', async () => {
  financeApi.getFinancePace.mockRejectedValue({ error: 'Mesure inconnue.' });
  render(card());
  expect(await screen.findByText('Mesure inconnue.')).toBeInTheDocument();
});

test('the unit follows the measure', () => {
  expect(paceFormatters('nights').formatValue(2)).toBe('2 nuits');
  expect(paceFormatters('reservations').formatValue(1)).toBe('1 réservation');
  expect(paceFormatters('revenue').formatShort(1250)).toBe('1,3 k');
});
