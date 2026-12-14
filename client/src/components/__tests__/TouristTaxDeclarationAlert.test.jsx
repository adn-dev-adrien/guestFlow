// specs/tourist-tax/tourist-tax-declaration-due-alert.md rule 7 — the home's « Taxe de séjour à déclarer »: the server's
// lines (month, logement, amount, « En retard » on a late one), each opening the report on that month and logement;
// « Ouvrir la taxe de séjour » opens the oldest month; nothing when the list is empty or unreadable.
import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import TouristTaxDeclarationAlert from '../TouristTaxDeclarationAlert';
import { financeApi } from '../../services/financeApi';

const ATTENTION = { key: 'tourist-tax-declaration', severity: 'urgent', count: 3, title: 'Taxe de séjour à déclarer', detail: '2 mois · 412,00 € · 2 en retard' };

const mockNavigate = vi.fn();
vi.mock('react-router', async (importOriginal) => ({ ...(await importOriginal()), useNavigate: () => mockNavigate }));
vi.mock('../../services/financeApi', () => ({ __esModule: true, financeApi: { getTouristTaxDeclarationsDue: vi.fn() } }));

const LINES = [
  { month: '2026-11', monthLabel: 'Novembre 2026', propertyId: 2, propertyName: 'Le Gîte', amount: 345.6, staysCount: 4, late: false },
  { month: '2026-10', monthLabel: 'Octobre 2026', propertyId: 2, propertyName: 'Le Gîte', amount: 52.4, staysCount: 2, late: true },
  { month: '2026-10', monthLabel: 'Octobre 2026', propertyId: 3, propertyName: 'L’Estiva', amount: 14, staysCount: 1, late: true },
];

const renderCard = () => render(<MemoryRouter><TouristTaxDeclarationAlert attention={ATTENTION} /></MemoryRouter>);

beforeEach(() => { vi.clearAllMocks(); });

test('rule 7 — each line shows month, logement and amount; the badge only on a late line', async () => {
  financeApi.getTouristTaxDeclarationsDue.mockResolvedValue({ lines: LINES });
  renderCard();
  expect(await screen.findByText('Novembre 2026')).toBeInTheDocument();
  expect(screen.getAllByText('Octobre 2026')).toHaveLength(2);
  expect(screen.getByText('345,60 €')).toBeInTheDocument();
  expect(screen.getByText('L’Estiva')).toBeInTheDocument();
  expect(screen.getAllByText('En retard')).toHaveLength(2);
});

test('rule 7 — a line opens the report on its month and logement, filtered on what is still to declare', async () => {
  financeApi.getTouristTaxDeclarationsDue.mockResolvedValue({ lines: LINES });
  renderCard();
  await userEvent.click(await screen.findByRole('button', { name: /L’Estiva/ }));
  expect(mockNavigate).toHaveBeenCalledWith('/finance/tourist-tax?period=month&month=2026-10&propertyId=3&declaration=todo');
});

test('rule 7 — « Ouvrir la taxe de séjour » opens the oldest line\'s month, every logement', async () => {
  financeApi.getTouristTaxDeclarationsDue.mockResolvedValue({ lines: LINES });
  renderCard();
  await userEvent.click(await screen.findByRole('button', { name: 'Ouvrir la taxe de séjour' }));
  expect(mockNavigate).toHaveBeenCalledWith('/finance/tourist-tax?period=month&month=2026-10&declaration=todo');
});

test('rule 10 — an empty list or a failed read draws nothing', async () => {
  financeApi.getTouristTaxDeclarationsDue.mockResolvedValue({ lines: [] });
  const first = renderCard();
  await vi.waitFor(() => expect(financeApi.getTouristTaxDeclarationsDue).toHaveBeenCalled());
  await act(async () => {});
  expect(first.container).toBeEmptyDOMElement();
  first.unmount();
  financeApi.getTouristTaxDeclarationsDue.mockRejectedValue(new Error('down'));
  const second = renderCard();
  await vi.waitFor(() => expect(financeApi.getTouristTaxDeclarationsDue).toHaveBeenCalledTimes(2));
  await act(async () => {});
  expect(second.container).toBeEmptyDOMElement();
});
