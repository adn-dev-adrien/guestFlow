// specs/emails/guest-email-texts-made-simple.md rule 43 amendment (loop R2, RR2-6) — a fixed-mode email (payment
// request, cancellation notice) shows its mode and the server's hint, with no mode menu item and no select.
import React from 'react';
import { vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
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
import EmailTemplatesPage from '../EmailTemplatesPage';

const PAY = {
  id: 7, stableKey: 'balance_request', textsSection: 'payment', shipped: true, displayName: 'Demande de solde',
  when: { editable: false, label: 'x', sentence: 'Envoyé sur validation' },
  name: 'Demande de solde', subject: 'S', body: 'B', dayOffset: 0, sendMode: 'manual', enabled: 1,
  sendModeLocked: true, sendModeLabel: 'Manuel (demande d’argent)', sendModeHint: 'Part sur ma validation, jamais seul.',
};

beforeEach(() => {
  vi.clearAllMocks();
  emailsApi.getEmailTemplatesTimeline.mockResolvedValue({ groups: [{ id: 'booking', label: 'À la réservation', templates: [PAY] }] });
  emailsApi.getEmailTemplate.mockImplementation(async () => PAY);
  emailsApi.getEmailTemplateVariables.mockResolvedValue({ variables: [], conditions: [] });
  emailsApi.getPendingEmails.mockResolvedValue([]);
});

test('rule 43 — a payment request offers no automatic mode and shows the server hint', async () => {
  render(<MemoryRouter><EmailTemplatesPage /></MemoryRouter>);
  expect(await screen.findByText('Manuel (demande d’argent)')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Plus d’actions : Demande de solde' }));
  expect(screen.queryByRole('menuitem', { name: /Envoi automatique/ })).toBeNull();
  fireEvent.click(screen.getByRole('menuitem', { name: 'Modifier le modèle' }));
  await screen.findByRole('heading', { name: 'Demande de solde' });
  expect(screen.getByText('Part sur ma validation, jamais seul.')).toBeInTheDocument();
  expect(screen.queryByText('Manuel : attend ma validation')).toBeNull();
});
