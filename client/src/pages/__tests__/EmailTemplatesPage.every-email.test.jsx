// specs/emails/guest-email-texts-made-simple.md rule 53 — every email opens « Textes des e-mails » on its
// section, the operator's own included, carrying where it comes from (rule 57); « Nouveau modèle » and
// « ⋯ › Modifier le modèle » still open the one editor (rule 56).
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
const navigate = vi.hoisted(() => vi.fn());
vi.mock('react-router', async (importOriginal) => ({ ...(await importOriginal()), useNavigate: () => navigate }));

import { emailsApi } from '../../services/emailsApi';
import EmailTemplatesPage from '../EmailTemplatesPage';

const WHEN = { editable: false, label: 'À la réservation', sentence: 'Envoyé à la réservation' };
const DATES = { id: 5, stableKey: 'dates_unavailable_notice', textsSection: 'dates-taken', shipped: true, displayName: 'Dates plus disponibles', name: 'Dates', when: WHEN, sendMode: 'auto', enabled: 1 };
const OWN = { id: 8, stableKey: null, textsSection: 'template-8', shipped: false, displayName: 'Bienvenue', name: 'Bienvenue', when: { ...WHEN, editable: true, days: 0, direction: 'same', anchorLabel: 'l’arrivée' }, sendMode: 'manual', enabled: 1 };

beforeEach(() => {
  vi.clearAllMocks();
  emailsApi.getEmailTemplatesTimeline.mockResolvedValue({ groups: [{ id: 'booking', label: 'À la réservation', templates: [DATES, OWN] }] });
  emailsApi.getEmailTemplate.mockImplementation(async (id) => ({ ...[DATES, OWN].find((t) => t.id === id), subject: 'S', body: 'B', dayOffset: 0 }));
  emailsApi.getEmailTemplateVariables.mockResolvedValue({ variables: [], conditions: [] });
  emailsApi.getPendingEmails.mockResolvedValue([]);
});

const renderPage = () => render(<MemoryRouter initialEntries={['/emails']}><EmailTemplatesPage /></MemoryRouter>);

test('rule 53: « Dates plus disponibles » opens its section, with the page as origin', async () => {
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: /^Modifier les textes : Dates plus disponibles/ }));
  expect(navigate).toHaveBeenCalledWith('/settings/emails/textes#dates-taken', { state: { from: '/emails' } });
});

test('rule 53: a template of the operator’s own opens its section too, not the editor', async () => {
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: /^Modifier les textes : Bienvenue/ }));
  expect(navigate).toHaveBeenCalledWith('/settings/emails/textes#template-8', { state: { from: '/emails' } });
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('rule 53: « ⋯ › Modifier les textes » carries the origin; « Modifier le modèle » opens the editor', async () => {
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: 'Plus d’actions : Bienvenue' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Modifier les textes' }));
  expect(navigate).toHaveBeenCalledWith('/settings/emails/textes#template-8', { state: { from: '/emails' } });
  fireEvent.click(screen.getByRole('button', { name: 'Plus d’actions : Bienvenue' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Modifier le modèle' }));
  expect(await screen.findByRole('heading', { name: 'Bienvenue' })).toBeInTheDocument();
});

test('rule 56: « Nouveau modèle » opens the editor', async () => {
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: 'Nouveau modèle' }));
  expect(await screen.findByRole('heading', { name: 'Nouveau modèle' })).toBeInTheDocument();
  expect(await screen.findByLabelText(/Nom du modèle/)).toBeInTheDocument();
});
