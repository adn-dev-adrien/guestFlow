/**
 * specs/pricing/booking-pace-readability.md — one answer, one curve, one row per month: the horizon and measure
 * switches, the answer, the rows (tick only when comparable, keyboard, aria), the month tap that swaps the
 * answer and the curve and the tap that returns, last year's line only where the server draws it.
 * Everything shown comes from the payload; the card does no counting.
 */
import React from 'react';
import { vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../services/financeApi', () => ({ __esModule: true, financeApi: { getFinancePace: vi.fn(), getFinancePaceMonth: vi.fn() } }));

import { financeApi } from '../../services/financeApi';
import BookingPaceCard from '../BookingPaceCard';
import { paceFixture, rowFixture, monthPaceFixture, curveFixture, answerFixture } from './bookingPaceFixtures';

const card = (props = {}) => <BookingPaceCard propertyId="" refreshKey={0} horizon="fy" onHorizonChange={() => {}} {...props} />;
const rows = [
  rowFixture(),
  rowFixture({ month: '2027-07', tick: 'juil.', current: 1, sameTimeLastYear: 2, delta: -1, tone: 'error', deltaLabel: '▼ −1', figures: '1 / 2', bar: { final: 3, current: 2, tick: 3 }, ariaLabel: 'Juillet 2027 : 1 nuit réservée' }),
  rowFixture({ month: '2027-08', tick: 'août', current: 0, sameTimeLastYear: 0, delta: 0, tone: 'neutral', deltaLabel: '=', figures: '0 / 0', bar: { final: 0, current: 0, tick: 0 }, ariaLabel: 'Août 2027 : 0 nuit réservée' }),
];

beforeEach(() => { vi.clearAllMocks(); });

test('rule 1 — the horizon switch is labelled by the server and reports the choice', async () => {
  financeApi.getFinancePace.mockResolvedValue(paceFixture({ months: rows }));
  const onHorizonChange = vi.fn();
  render(card({ onHorizonChange }));
  const year = await screen.findByRole('button', { name: 'Exercice 2026-2027' });
  expect(year).toHaveAttribute('aria-pressed', 'true');
  await userEvent.click(screen.getByRole('button', { name: '12 prochains mois' }));
  expect(onHorizonChange).toHaveBeenCalledWith('rolling');
});

test('rule 1 — the horizon is sent to the server with the measure, nights by default (rule 2)', async () => {
  financeApi.getFinancePace.mockResolvedValue(paceFixture({ months: rows, horizon: { kind: 'rolling', label: '12 prochains mois', from: '2026-12-01', to: '2027-11-30' } })); // date-literal-ok: pure inputs
  render(card({ horizon: 'rolling', propertyId: '3' }));
  await screen.findByText(/contre 6 l'an dernier/);
  expect(financeApi.getFinancePace).toHaveBeenCalledWith({ propertyId: '3', metric: 'nights', horizon: 'rolling' });
  expect(screen.getByRole('button', { name: 'Nuits' })).toHaveAttribute('aria-pressed', 'true');
});

test('rule 3 — the answer: title, badge and the two sentences, as the server wrote them', async () => {
  financeApi.getFinancePace.mockResolvedValue(paceFixture({ months: rows }));
  render(card());
  expect(await screen.findByTestId('pace-answer-title')).toHaveTextContent("En avance sur l'an dernier à la même date");
  expect(screen.getByText('▲ +16,7 % vs N-1')).toBeInTheDocument();
  expect(screen.getByText(/L'an dernier a fini à 8 : déjà 88 % atteints\./)).toBeInTheDocument();
  expect(screen.getByRole('img', { name: /En avance sur l'an dernier/ })).toBeInTheDocument();
});

test('rule 5 — not comparable: no last-year line is drawn, the final marker and the notice stay', async () => {
  financeApi.getFinancePace.mockResolvedValue(paceFixture({
    comparable: false, months: [rowFixture({ sameTimeLastYear: null, delta: null, tone: 'neutral', deltaLabel: '', bar: { final: 100, current: 10, tick: null } })],
    answer: answerFixture({ title: '6 nuits réservées au 7 déc.', change: null, text: "L'an dernier a fini à 8 nuits.", notice: 'Comparaison à partir du 13 avril 2027.' }),
    curve: curveFixture({ gap: null, points: [{ date: '2026-04-13', current: 0, lastYear: null }, { date: '2026-12-07', current: 6, lastYear: null }, { date: '2027-12-31', current: null, lastYear: null }] }), // date-literal-ok: pure inputs
  }));
  render(card());
  await screen.findByText('Comparaison à partir du 13 avril 2027.');
  expect(screen.queryByTestId('pace-last-year-line')).not.toBeInTheDocument();
  expect(screen.queryByTestId('pace-gap')).not.toBeInTheDocument();
  expect(screen.getByTestId('pace-final-marker')).toHaveTextContent("final l'an dernier : 8");
  expect(screen.getByTestId('pace-current-line')).toBeInTheDocument();
  expect(screen.queryByText(/vs N-1/)).not.toBeInTheDocument();
});

test('rule 4 — comparable: both lines, the gap labelled at today, the final marker', async () => {
  financeApi.getFinancePace.mockResolvedValue(paceFixture({ months: rows }));
  render(card());
  await screen.findByTestId('pace-answer-title');
  expect(screen.getByTestId('pace-last-year-line')).toBeInTheDocument();
  expect(within(screen.getByTestId('pace-gap')).getByText('+1')).toBeInTheDocument();
  expect(screen.getByTestId('pace-final-marker')).toHaveTextContent("final l'an dernier : 8");
});

test('rule 6 — one bar per month: figures, écart and its tone; the tick only when the server sends it', async () => {
  financeApi.getFinancePace.mockResolvedValue(paceFixture({ months: [rows[0], rowFixture({ month: '2027-09', tick: 'sept.', sameTimeLastYear: null, delta: null, deltaLabel: '', tone: 'neutral', bar: { final: 50, current: 10, tick: null }, ariaLabel: 'Septembre 2027 : 6 nuits réservées' })] }));
  render(card());
  const june = await screen.findByRole('button', { name: /^Juin 2027 : 6 nuits réservées, l'an dernier à la même date 4/ });
  expect(within(june).getByText('6 / 62')).toBeInTheDocument();
  expect(within(june).getByText('▲ +2')).toBeInTheDocument();
  expect(within(june).getByTestId('pace-bar-tick')).toHaveStyle({ bottom: 'calc(6% - 1px)' });
  const september = screen.getByRole('button', { name: 'Septembre 2027 : 6 nuits réservées' });
  expect(within(september).queryByText('—')).not.toBeInTheDocument();
  expect(within(september).queryByTestId('pace-bar-tick')).not.toBeInTheDocument();
});

test('rule 7 — a tap on a month swaps the answer and the curve to that month; a second tap goes back', async () => {
  financeApi.getFinancePace.mockResolvedValue(paceFixture({ months: rows }));
  financeApi.getFinancePaceMonth.mockResolvedValue(monthPaceFixture());
  render(card());
  const june = await screen.findByRole('button', { name: /^Juin 2027/ });
  expect(june).toHaveAttribute('aria-pressed', 'false');
  await userEvent.click(june);
  expect(await screen.findByText(/L'an dernier a fini à 6 : déjà 100 % atteints\./)).toBeInTheDocument();
  expect(financeApi.getFinancePaceMonth).toHaveBeenCalledWith('2027-06', { propertyId: '', metric: 'nights' });
  expect(screen.getByText('Juin 2027')).toBeInTheDocument();
  expect(screen.getByText('▲ +50 % vs N-1')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^Juin 2027/ })).toHaveAttribute('aria-pressed', 'true');
  await userEvent.click(screen.getByRole('button', { name: /^Juin 2027/ }));
  expect(await screen.findByText(/déjà 88 % atteints/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^Juin 2027/ })).toHaveAttribute('aria-pressed', 'false');
});

test('rule 7 — the keyboard opens a month with Enter or Space', async () => {
  financeApi.getFinancePace.mockResolvedValue(paceFixture({ months: rows }));
  financeApi.getFinancePaceMonth.mockResolvedValue(monthPaceFixture());
  render(card());
  const july = await screen.findByRole('button', { name: /^Juillet 2027/ });
  july.focus();
  await userEvent.keyboard('{Enter}');
  await waitFor(() => expect(financeApi.getFinancePaceMonth).toHaveBeenCalledWith('2027-07', expect.any(Object)));
  await userEvent.keyboard(' ');
  await waitFor(() => expect(screen.getByRole('button', { name: /^Juillet 2027/ })).toHaveAttribute('aria-pressed', 'false'));
});

test('rule 8 — the pickup chips sit with the rows, last year\'s figure only when the server sends it', async () => {
  financeApi.getFinancePace.mockResolvedValue(paceFixture({ months: rows, pickup: { last7: { current: 2, lastYear: null }, last30: { current: 5, lastYear: 3 } } }));
  render(card());
  expect(await screen.findByText('Pris ces 7 derniers jours')).toBeInTheDocument();
  expect(screen.getByText('+2 nuits')).toBeInTheDocument();
  expect(screen.getByText(/l'an dernier \+3 nuits/)).toBeInTheDocument();
  expect(screen.getAllByText(/l'an dernier \+/)).toHaveLength(1);
});

test('rule 7 — a month that fails to load says so and keeps the horizon\'s answer', async () => {
  financeApi.getFinancePace.mockResolvedValue(paceFixture({ months: rows }));
  financeApi.getFinancePaceMonth.mockRejectedValue({ error: 'x' });
  render(card());
  await userEvent.click(await screen.findByRole('button', { name: /^Juin 2027/ }));
  expect(await screen.findByText('Impossible de charger ce mois.')).toBeInTheDocument();
  expect(screen.getByText(/déjà 88 % atteints/)).toBeInTheDocument();
});
