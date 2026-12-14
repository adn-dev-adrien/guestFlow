/**
 * DevisPublicRequestAlert — one clickable row per website request on the home
 * (specs/devis/devis-created-date-and-home-rows.md rules 5-9).
 */
import React from 'react';
import { vi } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router';

vi.mock('../../../services/dashboardApi', () => ({ __esModule: true, dashboardApi: { getPublicDevisPending: vi.fn() } }));

import { dashboardApi } from '../../../services/dashboardApi';
import DevisPublicRequestAlert from '../DevisPublicRequestAlert';

const ATTENTION = { key: 'site-requests', severity: 'todo', count: 2, title: 'Demandes de devis depuis le site', detail: '2 devis en attente' };

const hoursAgo = (h) => new Date(Date.now() - h * 3600 * 1000).toISOString();

const request = (over = {}) => ({
  id: 41, devisNumber: 'D-2026-041', clientName: 'Jean Dupont', propertyName: 'La Granja',
  // date-literal-ok: stay dates the card only displays, compared with nothing
  startDate: '2026-03-12', endDate: '2026-03-15', createdAt: hoursAgo(2), ...over,
});

function Where() {
  const { pathname, search } = useLocation();
  return <p data-testid="where">{pathname}{search}</p>;
}

const renderCard = () => render(
  <MemoryRouter initialEntries={['/']}>
    <Routes>
      <Route path="*" element={<><DevisPublicRequestAlert attention={ATTENTION} /><Where /></>} />
    </Routes>
  </MemoryRouter>,
);

beforeEach(() => {
  dashboardApi.getPublicDevisPending.mockReset();
});

test('rule 9 — while pending, when the list is empty and when the fetch fails, the subject keeps its words and « Voir les devis », with no rows', async () => {
  const expectBare = () => {
    expect(screen.getByText('2 devis en attente')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Voir les devis' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Ouvrir le devis/ })).not.toBeInTheDocument();
  };
  dashboardApi.getPublicDevisPending.mockReturnValue(new Promise(() => {}));
  const pending = renderCard();
  expectBare();
  pending.unmount();

  dashboardApi.getPublicDevisPending.mockResolvedValue({ alerts: [] });
  const empty = renderCard();
  await act(() => dashboardApi.getPublicDevisPending.mock.results.at(-1).value);
  expectBare();
  empty.unmount();

  dashboardApi.getPublicDevisPending.mockRejectedValue(new Error('boom'));
  renderCard();
  await act(() => dashboardApi.getPublicDevisPending.mock.results.at(-1).value.catch(() => {}));
  expectBare();
});

test('rules 5-6 — one row per request, in the server order, with name · lodging, the stay dates and « Reçue il y a … »', async () => {
  dashboardApi.getPublicDevisPending.mockResolvedValue({
    alerts: [request(), request({ id: 42, devisNumber: 'D-2026-042', clientName: 'Marie Durand', propertyName: '', createdAt: hoursAgo(26) })],
  });
  renderCard();
  const rows = await screen.findAllByRole('link', { name: /^Ouvrir le devis / });
  expect(screen.getByText('Demandes de devis depuis le site')).toBeInTheDocument();
  expect(screen.getByText('2 devis en attente')).toBeInTheDocument();
  expect(rows).toHaveLength(2);
  expect(rows[0]).toHaveTextContent('Jean Dupont · La Granja');
  expect(rows[0]).toHaveTextContent(/Du .* au /);
  expect(rows[0]).toHaveTextContent('Reçue il y a 2 h');
  expect(rows[1]).toHaveTextContent('Marie Durand');
  expect(rows[1]).not.toHaveTextContent('·');
  expect(rows[1]).toHaveTextContent('Reçue il y a 1 j');
});

test('rule 7 — a row is a link named for the devis, opening it with « Retour » to the home', async () => {
  dashboardApi.getPublicDevisPending.mockResolvedValue({ alerts: [request()] });
  renderCard();
  const link = await screen.findByRole('link', { name: 'Ouvrir le devis D-2026-041 de Jean Dupont' });
  expect(link).toHaveAttribute('href', '/reservations/new?mode=devis&devisId=41&from=%2F');
  await userEvent.click(link);
  expect(screen.getByTestId('where')).toHaveTextContent('/reservations/new?mode=devis&devisId=41&from=%2F');
});

test('rule 6 — a request with no creation time has no « Reçue » line', async () => {
  dashboardApi.getPublicDevisPending.mockResolvedValue({ alerts: [request({ createdAt: '' })] });
  renderCard();
  const link = await screen.findByRole('link', { name: /^Ouvrir le devis / });
  expect(link).not.toHaveTextContent('Reçue');
});

test('rule 5 — thirty requests are thirty rows, no cap', async () => {
  dashboardApi.getPublicDevisPending.mockResolvedValue({ alerts: Array.from({ length: 30 }, (_, i) => request({ id: 100 + i, devisNumber: `D-${i}` })) });
  renderCard();
  expect(await screen.findAllByRole('link', { name: /^Ouvrir le devis / })).toHaveLength(30);
});

test('rule 8 — « Voir les devis » opens the list filtered on website requests', async () => {
  dashboardApi.getPublicDevisPending.mockResolvedValue({ alerts: [request()] });
  renderCard();
  await userEvent.click(await screen.findByRole('button', { name: 'Voir les devis' }));
  expect(screen.getByTestId('where')).toHaveTextContent('/devis?origin=public');
});

test('rule 7 — a request with no devis number is still named: « Ouvrir le devis de X », no double space', async () => {
  dashboardApi.getPublicDevisPending.mockResolvedValue({ alerts: [request({ devisNumber: '' })] });
  renderCard();
  expect(await screen.findByRole('link', { name: 'Ouvrir le devis de Jean Dupont' })).toBeInTheDocument();
});

test('rule 9 — refetches every 5 minutes: a request handled elsewhere leaves its row, the card stays', async () => {
  vi.useFakeTimers();
  try {
    dashboardApi.getPublicDevisPending.mockResolvedValueOnce({ alerts: [request()] }).mockResolvedValueOnce({ alerts: [] });
    renderCard();
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByText('Jean Dupont · La Granja')).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60 * 1000); });
    expect(dashboardApi.getPublicDevisPending).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Jean Dupont · La Granja')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Voir les devis' })).toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});
