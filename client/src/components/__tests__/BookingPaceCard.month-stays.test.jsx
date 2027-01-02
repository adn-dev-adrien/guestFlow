// specs/pricing/booking-pace-readability.md rules 7 and 10 — a month tapped opens the list of its stays; the answer
// and the curve stay. Guests and amounts are invented.
import React from 'react';
import { vi } from 'vitest';
import { render, screen, act, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../services/financeApi', () => ({ __esModule: true, financeApi: { getFinancePace: vi.fn(), getFinancePaceMonth: vi.fn() } }));

import { financeApi } from '../../services/financeApi';
import BookingPaceCard from '../BookingPaceCard';
import { paceFixture, rowFixture, monthStaysFixture, stayList, stayRow } from './bookingPaceFixtures';

const months = [rowFixture(), rowFixture({ month: '2027-07', tick: 'juil.', ariaLabel: 'Juillet 2027 : 1 nuit réservée' })];
const onOpenReservation = vi.fn();
const card = (props = {}) => <BookingPaceCard propertyId="" refreshKey={0} horizon="fy" onHorizonChange={() => {}} onOpenReservation={onOpenReservation} {...props} />;
const june = () => screen.getByRole('button', { name: /^Juin 2027/ });
const july = () => screen.getByRole('button', { name: /^Juillet 2027/ });
const panel = () => screen.queryByRole('region', { name: /^Séjours/ });
const open = async () => {
  await userEvent.click(await screen.findByRole('button', { name: /^Juin 2027/ }));
  return screen.findByRole('region', { name: 'Séjours de juin' });
};

beforeEach(() => {
  vi.clearAllMocks();
  financeApi.getFinancePace.mockResolvedValue(paceFixture({ months }));
  financeApi.getFinancePaceMonth.mockResolvedValue(monthStaysFixture());
});

test('rule 7 — the list opens under the bars; the answer, the curve and the pickup stay', async () => {
  render(card());
  await screen.findByTestId('pace-answer-title');
  expect(june()).toHaveAttribute('aria-expanded', 'false');
  const region = await open();
  expect(june()).toHaveAttribute('aria-expanded', 'true');
  expect(june()).toHaveAttribute('aria-controls', region.id);
  expect(financeApi.getFinancePaceMonth).toHaveBeenCalledWith('2027-06', { propertyId: '', metric: 'nights' });
  expect(screen.getByText(/déjà 88 % atteints/)).toBeInTheDocument();
  expect(screen.getByTestId('pace-current-line')).toBeInTheDocument();
  expect(screen.getByText('Pris ces 7 derniers jours')).toBeInTheDocument();
});

test('rule 10 — two lists with their heads and lines; an empty one says so', async () => {
  render(card());
  const region = await open();
  expect(within(region).getByText('Exercice 2026-2027 · juin 2027')).toBeInTheDocument();
  expect(within(region).getByText(/1 séjour · 710 €/)).toBeInTheDocument();
  expect(within(region).getByText('réservé le 2 déc. 2026')).toBeInTheDocument();
  expect(within(region).getByText("L'an dernier · juin 2026")).toBeInTheDocument();
  expect(within(region).getByText('Aucun séjour.')).toBeInTheDocument();
  expect(within(region).getAllByRole('listitem')).toHaveLength(1);
});

test('rule 10 — this year comes first, each list under its own head', async () => {
  financeApi.getFinancePaceMonth.mockResolvedValue(monthStaysFixture({
    lastYear: stayList({ label: "L'an dernier · juin 2026", rows: [stayRow({ id: 12, clientName: 'Hugo Blin' })] }),
  }));
  render(card());
  const region = await open();
  const lists = within(region).getAllByRole('list');
  expect(lists.map((l) => l.getAttribute('aria-label'))).toEqual(['Exercice 2026-2027 · juin 2027', "L'an dernier · juin 2026"]);
  expect(within(lists[0]).getByText('Camille Roux')).toBeInTheDocument();
  expect(within(lists[1]).getByText('Hugo Blin')).toBeInTheDocument();
});

test('rule 7 — another logement or a refresh reloads the open list', async () => {
  const { rerender } = render(card());
  await open();
  rerender(card({ propertyId: '2' }));
  await waitFor(() => expect(financeApi.getFinancePaceMonth).toHaveBeenLastCalledWith('2027-06', { propertyId: '2', metric: 'nights' }));
  const calls = financeApi.getFinancePaceMonth.mock.calls.length;
  rerender(card({ propertyId: '2', refreshKey: 1 }));
  await waitFor(() => expect(financeApi.getFinancePaceMonth).toHaveBeenCalledTimes(calls + 1));
});

test('rule 10 — a line opens its fiche and names it; a stay without an amount says so', async () => {
  financeApi.getFinancePaceMonth.mockResolvedValue(monthStaysFixture({
    thisYear: stayList({ rows: [stayRow({ amountMissing: true, amount: 0, platform: null, bookedLabel: null })] }),
  }));
  render(card());
  const region = await open();
  expect(within(region).getByText('Montant à saisir')).toBeInTheDocument();
  await userEvent.click(within(region).getByRole('button', { name: 'Ouvrir la fiche de Camille Roux, 14 juin → 17 juin, 3 nuits, Montant à saisir' }));
  expect(onOpenReservation).toHaveBeenCalledWith(41);
});

test('rule 7 — a second tap or ✕ closes the list and the focus is on the month; the keyboard opens it', async () => {
  render(card());
  await open();
  await userEvent.click(june());
  expect(panel()).not.toBeInTheDocument();
  expect(june()).toHaveFocus();
  await userEvent.keyboard('{Enter}');
  await userEvent.click(await screen.findByRole('button', { name: 'Fermer la liste' }));
  expect(panel()).not.toBeInTheDocument();
  expect(june()).toHaveFocus();
  expect(june()).toHaveAttribute('aria-expanded', 'false');
});

test('rule 7 — another month replaces the list, the measure reloads it, the horizon closes it', async () => {
  const { rerender } = render(card());
  await open();
  await userEvent.click(july());
  await waitFor(() => expect(financeApi.getFinancePaceMonth).toHaveBeenLastCalledWith('2027-07', { propertyId: '', metric: 'nights' }));
  expect(june()).toHaveAttribute('aria-expanded', 'false');
  await userEvent.click(screen.getByRole('button', { name: 'Réservations' }));
  await waitFor(() => expect(financeApi.getFinancePaceMonth).toHaveBeenLastCalledWith('2027-07', { propertyId: '', metric: 'reservations' }));
  rerender(card({ horizon: 'rolling' }));
  await screen.findByTestId('pace-answer-title');
  expect(panel()).not.toBeInTheDocument();
});

test('rule 10 — an error shows in the panel with « Réessayer »', async () => {
  let answer;
  financeApi.getFinancePaceMonth.mockRejectedValueOnce({ error: 'x' }).mockReturnValueOnce(new Promise((r) => { answer = r; }));
  render(card());
  await userEvent.click(await screen.findByRole('button', { name: /^Juin 2027/ }));
  expect(await screen.findByText('Impossible de charger les séjours de ce mois.')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: /Réessayer/ }));
  expect(screen.queryByText('Impossible de charger les séjours de ce mois.')).not.toBeInTheDocument();
  await act(async () => { answer(monthStaysFixture()); });
  expect(await screen.findByRole('region', { name: 'Séjours de juin' })).toBeInTheDocument();
});

test('rule 10 — a late answer for a month already left is dropped', async () => {
  let resolveJune;
  financeApi.getFinancePaceMonth.mockImplementation((m) => (m === '2027-06'
    ? new Promise((r) => { resolveJune = r; })
    : Promise.resolve(monthStaysFixture({ month: '2027-07', title: 'Séjours de juillet' }))));
  render(card());
  await userEvent.click(await screen.findByRole('button', { name: /^Juin 2027/ }));
  await userEvent.click(july());
  await screen.findByRole('region', { name: 'Séjours de juillet' });
  await act(async () => { resolveJune(monthStaysFixture()); });
  expect(screen.getByRole('region', { name: 'Séjours de juillet' })).toBeInTheDocument();
  expect(screen.queryByText('Séjours de juin')).not.toBeInTheDocument();
});
