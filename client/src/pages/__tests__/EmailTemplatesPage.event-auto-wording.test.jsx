// specs/emails/guest-email-texts-made-simple.md rule 43 (loop R14, 2026-11-28) — a template whose moment the server fixes (« Solde reçu »: when the balance is paid online) says so
// under « Automatique »: the menu, the helper and the confirmation read the server's sentence, never « à 08:00, à sa date ».
import React from 'react';
import { vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

vi.mock('../../hooks/usePlugins', () => ({ usePlugin: () => true }));
vi.mock('../../services/emailsApi', () => ({
  __esModule: true, emailsApi: {
    getEmailTemplates: vi.fn(),
    getEmailTemplatesTimeline: vi.fn(),
    getEmailTemplate: vi.fn(),
    describeTemplateWhen: vi.fn(),
    getEmailTemplateVariables: vi.fn(),
    getPendingEmails: vi.fn(),
    createEmailTemplate: vi.fn(),
    updateEmailTemplate: vi.fn(),
    deleteEmailTemplate: vi.fn(),
  },
}));
vi.mock('../../components/DialogProvider', () => {
  const stableToast = { showSuccess: vi.fn(), showError: vi.fn() };
  const stableDialogs = { confirm: vi.fn(), alert: vi.fn() };
  return { __esModule: true, useAppDialogs: () => stableDialogs, useToast: () => stableToast };
});

import { emailsApi } from '../../services/emailsApi';
import { useAppDialogs } from '../../components/DialogProvider';
import EmailTemplatesPage from '../EmailTemplatesPage';

const SENTENCE = 'Envoyé quand le solde est payé en ligne';
const BALANCE = {
  id: 5, stableKey: 'balance_received', textsSection: 'balance_received', shipped: true, name: 'Solde reçu', displayName: 'Solde reçu', subject: 'S', body: 'B',
  dayOffset: 0, sendMode: 'manual', enabled: 1,
  when: { editable: false, event: true, label: 'Quand le solde est payé en ligne', sentence: SENTENCE },
};

beforeEach(() => {
  vi.clearAllMocks();
  emailsApi.getEmailTemplatesTimeline.mockResolvedValue({ groups: [{ id: 'during', label: 'Pendant', templates: [BALANCE] }] });
  emailsApi.getEmailTemplate.mockResolvedValue(BALANCE);
  emailsApi.getEmailTemplateVariables.mockResolvedValue({ variables: [], conditions: [] });
  emailsApi.getPendingEmails.mockResolvedValue([]);
  emailsApi.updateEmailTemplate.mockResolvedValue({});
});

const renderPage = () => render(<MemoryRouter><EmailTemplatesPage /></MemoryRouter>);
const openEditor = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'Plus d’actions : Solde reçu' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Modifier le modèle' }));
};

test('the editor words « Automatique » with the server’s sentence and never says 08:00', async () => {
  renderPage();
  await openEditor();
  fireEvent.mouseDown(await screen.findByRole('combobox'));
  expect(await screen.findByRole('option', { name: 'Automatique : envoyé quand le solde est payé en ligne' })).toBeInTheDocument();
  expect(screen.queryByText(/08:00/)).toBeNull();
  fireEvent.click(screen.getByRole('option', { name: /Automatique/ }));
  expect(await screen.findByText(`Part sans validation. ${SENTENCE}.`)).toBeInTheDocument();
  expect(screen.queryByText(/à sa date/)).toBeNull();
});

test('the confirmation, from the editor, names the moment of the event', async () => {
  const { confirm } = useAppDialogs();
  confirm.mockResolvedValue(false);
  renderPage();
  await openEditor();
  fireEvent.mouseDown(await screen.findByRole('combobox'));
  fireEvent.click(await screen.findByRole('option', { name: /Automatique/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await waitFor(() => expect(confirm).toHaveBeenCalled());
  expect(confirm.mock.calls[0][0].message).toBe(`Cet e-mail partira sans validation. ${SENTENCE}.`);
});

test('the row menu’s confirmation names the moment of the event too', async () => {
  const { confirm } = useAppDialogs();
  confirm.mockResolvedValue(false);
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: 'Plus d’actions : Solde reçu' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Envoi automatique…' }));
  await waitFor(() => expect(confirm).toHaveBeenCalled());
  expect(confirm.mock.calls[0][0].message).toBe(`Cet e-mail partira sans validation. ${SENTENCE}.`);
});
