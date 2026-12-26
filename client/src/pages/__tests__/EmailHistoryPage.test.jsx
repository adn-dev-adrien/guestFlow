/**
 * EmailHistoryPage — paginated log of sends / failures / acknowledged-skips with filters.
 * See specs/emails/email-automation.md §6.5 and rule 11 (the history page: most recent first, status badge,
 * subject, per-row view dialog).
 */

import React from 'react';
import { vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../services/emailsApi', () => ({ __esModule: true, emailsApi: { getEmailHistory: vi.fn(), getEmailTemplates: vi.fn(), previewEmail: vi.fn(), sendEmail: vi.fn() } }));

import { emailsApi } from '../../services/emailsApi';
import { MemoryRouter } from 'react-router';
import DialogProvider from '../../components/DialogProvider';
import EmailHistoryPage from '../EmailHistoryPage';

const api = { ...emailsApi };

const ROW = {
  id: 1,
  templateId: 10,
  reservationId: 42,
  reservationStartDate: '2026-07-10',
  sentAt: '2026-07-03 08:00:00',
  templateName: 'J-7',
  clientFullName: 'Jane S.',
  propertyName: 'Villa A',
  recipientEmail: 'jane@s.com',
  status: 'sent',
  renderedSubject: 'Préparation de votre séjour',
  renderedBody: 'Bonjour Jane,',
};

beforeEach(() => {
  Object.values(api).forEach((m) => m?.mockReset?.());
  api.getEmailTemplates.mockResolvedValue([{ id: 10, name: 'J-7' }]);
  api.getEmailHistory.mockResolvedValue({ rows: [ROW], total: 1 });
  api.previewEmail?.mockResolvedValue({ to: 'jane@s.com', subject: 'S', body: 'B', missingVariables: [] });
  api.sendEmail?.mockResolvedValue({ ok: true });
});

test('loads the history and renders a row with its status badge + subject', async () => {
  render(<MemoryRouter><DialogProvider><EmailHistoryPage /></DialogProvider></MemoryRouter>);
  await waitFor(() => expect(api.getEmailHistory).toHaveBeenCalled());
  expect(await screen.findByText('jane@s.com')).toBeInTheDocument();
  expect(screen.getByText('Envoyé')).toBeInTheDocument();
  expect(screen.getByText('Préparation de votre séjour')).toBeInTheDocument();
  expect(screen.getByText('Jane S. · Villa A')).toBeInTheDocument();
});

test('shows the empty message when there are no rows', async () => {
  api.getEmailHistory.mockResolvedValue({ rows: [], total: 0 });
  render(<MemoryRouter><DialogProvider><EmailHistoryPage /></DialogProvider></MemoryRouter>);
  expect(await screen.findByText("Aucun e-mail dans l'historique")).toBeInTheDocument();
});

test('changing the status filter re-queries with the status param and resets to page 0', async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><DialogProvider><EmailHistoryPage /></DialogProvider></MemoryRouter>);
  await screen.findByText('jane@s.com');

  // The status filter is the first of the two Selects (status, then template).
  await user.click(screen.getAllByRole('combobox')[0]);
  await user.click(await screen.findByRole('option', { name: 'Échec' }));

  await waitFor(() => {
    const last = api.getEmailHistory.mock.calls.at(-1)[0];
    expect(last.status).toBe('failed');
    expect(last.offset).toBe(0);
  });
});

test('the reservation # filter is forwarded to the API', async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><DialogProvider><EmailHistoryPage /></DialogProvider></MemoryRouter>);
  await screen.findByText('jane@s.com');

  await user.type(screen.getByLabelText('Réservation #'), '100');

  await waitFor(() => {
    const last = api.getEmailHistory.mock.calls.at(-1)[0];
    expect(last.reservationId).toBe('100');
  });
});

test('pagination buttons are disabled on a single page', async () => {
  render(<MemoryRouter><DialogProvider><EmailHistoryPage /></DialogProvider></MemoryRouter>);
  await screen.findByText('jane@s.com');
  expect(screen.getByRole('button', { name: 'Précédent' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Suivant' })).toBeDisabled();
});

test('"Suivant" advances the page and re-queries with the next offset', async () => {
  const user = userEvent.setup();
  api.getEmailHistory.mockResolvedValue({ rows: [ROW], total: 120 }); // 3 pages of 50
  render(<MemoryRouter><DialogProvider><EmailHistoryPage /></DialogProvider></MemoryRouter>);
  await screen.findByText('jane@s.com');

  await user.click(screen.getByRole('button', { name: 'Suivant' }));

  await waitFor(() => {
    const last = api.getEmailHistory.mock.calls.at(-1)[0];
    expect(last.offset).toBe(50);
  });
});

test('clicking the view icon opens the log detail dialog', async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><DialogProvider><EmailHistoryPage /></DialogProvider></MemoryRouter>);
  const row = (await screen.findByText('jane@s.com')).closest('tr');
  await user.click(within(row).getByRole('button', { name: "Voir l'e-mail" }));

  expect(await screen.findByText('Bonjour Jane,')).toBeInTheDocument();
});

test('the resend icon opens the send dialog prefilled with the row template', async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><DialogProvider><EmailHistoryPage /></DialogProvider></MemoryRouter>);
  const row = (await screen.findByText('jane@s.com')).closest('tr');
  await user.click(within(row).getByRole('button', { name: 'Renvoyer cet e-mail' }));

  // EmailManualSendDialog opens and previews the (reservation, template) pair.
  await waitFor(() => expect(api.previewEmail).toHaveBeenCalledWith({ reservationId: 42, templateId: 10 }));
  expect(await screen.findByRole('button', { name: /Envoyer/ })).toBeInTheDocument();
});

test('the resend icon is disabled when the template was deleted', async () => {
  api.getEmailHistory.mockResolvedValue({ rows: [{ ...ROW, templateId: null, templateName: '' }], total: 1 });
  render(<MemoryRouter><DialogProvider><EmailHistoryPage /></DialogProvider></MemoryRouter>);
  const row = (await screen.findByText('jane@s.com')).closest('tr');
  expect(within(row).getByRole('button', { name: 'Renvoyer cet e-mail' })).toBeDisabled();
});
