// specs/payments/cheque-planned-bank-date.md rule 25 — the home card « Chèques à déposer ».
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import ChequesToDepositAlert from '../ChequesToDepositAlert';
import { CORE_ATTENTION_SUBJECTS } from '../attentionSubjects';
import { dashboardApi } from '../../services/dashboardApi';

vi.mock('../../services/dashboardApi', () => ({ dashboardApi: { getChequesToDeposit: vi.fn() } }));

const ATTENTION = { key: 'cheques-to-deposit', severity: 'todo', count: 1, title: 'Chèques à déposer', detail: '1 chèque · 640,00 €' };
const renderAlert = () => render(<MemoryRouter><ChequesToDepositAlert attention={ATTENTION} /></MemoryRouter>);

beforeEach(() => vi.clearAllMocks());

test('one line per cheque, opening its fiche', async () => {
  dashboardApi.getChequesToDeposit.mockResolvedValue({
    count: 1, totalCents: 64000,
    items: [{ label: 'Martin · Solde', amountCents: 64000, receivedDate: '2026-12-20', plannedBankDate: '2026-12-24', opens: '/reservations/9' }], // date-literal-ok: a fixed day handed to the component, nothing compares it with today
  });
  renderAlert();
  expect(await screen.findByText('Martin · Solde')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Ouvrir Martin · Solde' })).toHaveAttribute('href', expect.stringContaining('/reservations/9'));
  expect(screen.getByText(/640,00/, { selector: 'h6' })).toBeInTheDocument();
});

test('nothing is drawn without a cheque', async () => {
  dashboardApi.getChequesToDeposit.mockResolvedValue({ count: 0, totalCents: 0, items: [] });
  const { container } = renderAlert();
  await waitFor(() => expect(dashboardApi.getChequesToDeposit).toHaveBeenCalled());
  expect(container).toBeEmptyDOMElement();
});

test('the home knows the subject', () => {
  expect(CORE_ATTENTION_SUBJECTS['cheques-to-deposit']).toBe(ChequesToDepositAlert);
});
