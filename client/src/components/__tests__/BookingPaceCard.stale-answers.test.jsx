// Audit R5 (2026-10-30), specs/pricing/booking-pace.md rule 16 — the card never formats a payload in another measure's
// unit, and an answer for a measure already left is dropped.
import React from 'react';
import { vi } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../services/financeApi', () => ({ __esModule: true, financeApi: { getFinancePace: vi.fn(), getFinancePaceMonth: vi.fn() } }));

import { financeApi } from '../../services/financeApi';
import BookingPaceCard from '../BookingPaceCard';
import { paceFixture, answerFixture } from './bookingPaceFixtures';

const payload = (metric, current) => paceFixture({
  metric,
  answer: answerFixture({ title: `Phrase ${metric}.`, text: '' }),
  pickup: { last7: { current, lastYear: null }, last30: { current, lastYear: null } },
});

const deferred = () => {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
};

const card = () => <BookingPaceCard propertyId="" refreshKey={0} horizon="year" onHorizonChange={() => {}} />;

test('switching the measure shows the loading state, never the old figures in the new unit', async () => {
  const revenue = deferred();
  financeApi.getFinancePace.mockImplementation(({ metric }) => (metric === 'revenue' ? revenue.promise : Promise.resolve(payload(metric, 1))));
  render(card());
  expect(await screen.findAllByText('+1 nuit')).toHaveLength(2);
  await userEvent.click(screen.getByRole('button', { name: 'CA des nuits' }));
  expect(screen.queryByText(/\+1 €/)).not.toBeInTheDocument();
  expect(screen.queryByText('Phrase nights.')).not.toBeInTheDocument();
  await act(async () => { revenue.resolve(payload('revenue', 900)); });
  expect(await screen.findAllByText(/\+900\s€/)).toHaveLength(2);
});

test('a late answer for a measure already left is dropped', async () => {
  const revenue = deferred();
  financeApi.getFinancePace.mockImplementation(({ metric }) => (metric === 'revenue' ? revenue.promise : Promise.resolve(payload(metric, metric === 'reservations' ? 2 : 1))));
  render(card());
  await screen.findAllByText('+1 nuit');
  await userEvent.click(screen.getByRole('button', { name: 'CA des nuits' }));
  await userEvent.click(screen.getByRole('button', { name: 'Réservations' }));
  expect(await screen.findAllByText('+2 réservations')).toHaveLength(2);
  await act(async () => { revenue.resolve(payload('revenue', 3090)); });
  expect(screen.getAllByText('+2 réservations')).toHaveLength(2);
  expect(screen.queryByText(/3\s?090/)).not.toBeInTheDocument();
});
