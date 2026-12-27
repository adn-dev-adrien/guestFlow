// specs/planning/dashboard-day-strip-and-key-figures.md rules 10, 12, 13 — the home's two month figures.
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';

vi.mock('../../services/dashboardApi', () => ({ __esModule: true, dashboardApi: { getKeyFigures: vi.fn() } }));
import { dashboardApi } from '../../services/dashboardApi';
import DashboardKeyFigures from '../DashboardKeyFigures';

const HREF = '/finance?periode=month&mois=2026-12';
const PAYLOAD = {
  month: '2026-12',
  figures: [
    { key: 'collectedMonth', label: 'Encaissé ce mois', value: 3420.5, format: 'amount', caption: '', comparison: { change: 18, previous: 2898.2, unit: 'percent' }, href: HREF },
    { key: 'occupancyMonth', label: 'Occupation du mois', value: 62.5, format: 'percent', caption: '19 nuits sur 31', comparison: null, href: HREF },
  ],
};
const Where = () => { const l = useLocation(); return <div data-testid="where">{l.pathname + l.search}</div>; };
const renderIt = () => render(
  <MemoryRouter><ThemeProvider theme={theme}><Routes><Route path="/" element={<DashboardKeyFigures />} /><Route path="*" element={<Where />} /></Routes></ThemeProvider></MemoryRouter>,
);

beforeEach(() => vi.clearAllMocks());

test('skeleton tiles while loading, then the figures formatted from the server values', async () => {
  dashboardApi.getKeyFigures.mockResolvedValue(PAYLOAD);
  renderIt();
  expect(screen.getByTestId('key-figures-loading')).toBeInTheDocument();
  expect(await screen.findByText('Encaissé ce mois')).toBeInTheDocument();
  expect(screen.getByText(/3\s?421\s€/)).toBeInTheDocument();
  expect(screen.getByText('62,5 %')).toBeInTheDocument();
  expect(screen.getByText('19 nuits sur 31')).toBeInTheDocument();
  expect(screen.getByText(/N-1/)).toBeInTheDocument();
});

test('a tile is a link, named by its figure, to the Suivi financier on its href', async () => {
  dashboardApi.getKeyFigures.mockResolvedValue(PAYLOAD);
  renderIt();
  fireEvent.click(await screen.findByRole('link', { name: 'Occupation du mois : 62,5 %' }));
  expect(screen.getByTestId('where')).toHaveTextContent(HREF);
});

test('a load error shows « Réessayer », which loads again', async () => {
  dashboardApi.getKeyFigures.mockRejectedValueOnce(new Error('boom')).mockResolvedValue(PAYLOAD);
  renderIt();
  fireEvent.click(await screen.findByRole('button', { name: 'Réessayer' }));
  expect(await screen.findByText('Encaissé ce mois')).toBeInTheDocument();
  expect(dashboardApi.getKeyFigures).toHaveBeenCalledTimes(2);
});
