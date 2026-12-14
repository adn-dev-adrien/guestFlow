// specs/payments/payment-link-lifecycle.md rule 45 — the one email that leaves without validation shows its mode
// « Automatique (exception) », read-only: no mode menu item, no mode select in its editor; other templates keep both.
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

const NOTICE = {
  id: 5, stableKey: 'dates_unavailable_notice', textsSection: 'dates-taken', shipped: true, displayName: 'Dates plus disponibles',
  when: { editable: false, label: 'Quand les dates sont prises', sentence: 'Envoyé quand les dates sont prises' },
  name: 'Dates plus disponibles', subject: 'S', body: 'B', dayOffset: 0, sendMode: 'manual', enabled: 1,
  sendModeLocked: true, sendModeLabel: 'Automatique (exception)',
};
const OWN = { id: 2, stableKey: null, textsSection: 'template-2', shipped: false, displayName: 'Bienvenue', when: { editable: true, label: 'Le jour de l’arrivée', days: 0, direction: 'same', anchorLabel: 'l’arrivée' }, name: 'Bienvenue', subject: 'S', body: 'B', dayOffset: 0, sendMode: 'manual', enabled: 1 };

beforeEach(() => {
  vi.clearAllMocks();
  emailsApi.getEmailTemplatesTimeline.mockResolvedValue({ groups: [{ id: 'booking', label: 'À la réservation', templates: [NOTICE, OWN] }] });
  emailsApi.getEmailTemplate.mockImplementation(async (id) => [NOTICE, OWN].find((t) => t.id === id));
  emailsApi.getEmailTemplateVariables.mockResolvedValue({ variables: [], conditions: [] });
  emailsApi.getPendingEmails.mockResolvedValue([]);
});

test('rule 45 — the exception reads « Automatique (exception) » and offers no mode change', async () => {
  render(<MemoryRouter><EmailTemplatesPage /></MemoryRouter>);
  expect(await screen.findByText('Automatique (exception)')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Plus d’actions : Dates plus disponibles' }));
  expect(screen.queryByRole('menuitem', { name: /Envoi automatique|Revenir à l’envoi manuel/ })).toBeNull();
  fireEvent.click(screen.getByRole('menuitem', { name: 'Modifier le modèle' }));
  await screen.findByRole('heading', { name: 'Dates plus disponibles' });
  expect(screen.queryByText('Manuel : attend ma validation')).toBeNull();
  expect(screen.getAllByText('Automatique (exception)').length).toBeGreaterThan(1);
});

test('rule 45 — any other template keeps its mode menu and select', async () => {
  render(<MemoryRouter><EmailTemplatesPage /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Plus d’actions : Bienvenue' }));
  expect(screen.getByRole('menuitem', { name: 'Envoi automatique…' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('menuitem', { name: 'Modifier le modèle' }));
  await screen.findByRole('heading', { name: 'Bienvenue' });
  expect(screen.getByText('Manuel : attend ma validation')).toBeInTheDocument();
});

// Loop 2 r4, emails-e2 — guest-email-texts-made-simple rule 43: the emails that leave on an operator act show a fixed mode and no switch.
test('rule 43 — the session cancellation notice, the app link and the invoice offer no « Envoi automatique… »', async () => {
  const rows = [
    { id: 7, stableKey: 'session_cancellation_notice', displayName: 'Annulation de séance', sendModeLabel: 'Sur ma confirmation' },
    { id: 8, stableKey: 'guest_app_link', displayName: 'Lien de l’application', sendModeLabel: 'Manuel' },
    { id: 9, stableKey: 'outside_invoice', displayName: 'Facture', sendModeLabel: 'Manuel' },
  ].map((r) => ({
    ...r, textsSection: `t-${r.id}`, shipped: true, name: r.displayName, subject: 'S', body: 'B', dayOffset: 0, sendMode: 'manual', enabled: 1, sendModeLocked: true,
    when: { editable: false, label: 'Sur action', sentence: 'Envoyé sur action' },
  }));
  emailsApi.getEmailTemplatesTimeline.mockResolvedValue({ groups: [{ id: 'booking', label: 'À la réservation', templates: rows }] });
  render(<MemoryRouter><EmailTemplatesPage /></MemoryRouter>);
  for (const row of rows) {
    fireEvent.click(await screen.findByRole('button', { name: `Plus d’actions : ${row.displayName}` }));
    expect(screen.queryByRole('menuitem', { name: /Envoi automatique|Revenir à l’envoi manuel/ })).toBeNull();
    fireEvent.keyDown(document.activeElement || document.body, { key: 'Escape' });
  }
});
