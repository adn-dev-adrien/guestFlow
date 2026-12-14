// specs/plugins/plugins-phase-p-productisation.md rule 42 — a plugin installed from a package brings pages
// the open bundle lacks: leaving the assistant loads the app again instead of navigating inside it.
import React from 'react';
import { vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

vi.mock('../../services/emailsApi', () => ({ __esModule: true, emailsApi: { previewEmailDraft: vi.fn(), getEmailReadiness: vi.fn() } }));
vi.mock('../../services/settingsApi', () => ({
  __esModule: true, settingsApi: {
    getOnboarding: vi.fn(),
    saveOnboardingCompany: vi.fn(),
    saveOnboardingProperty: vi.fn(),
    saveOnboardingPlugins: vi.fn(),
    saveOnboardingEmails: vi.fn(),
    completeOnboarding: vi.fn(),
  },
}));
const refresh = vi.fn().mockResolvedValue();
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ refresh }) }));

import { emailsApi } from '../../services/emailsApi';
import { settingsApi } from '../../services/settingsApi';
import OnboardingPage from '../OnboardingPage';

const PLUGINS = [
  { id: 'sas', label: 'Arrivée et départ guidés', description: 'Le sas.', allowed: true, plan: null, state: 'available', recommended: true },
];

beforeEach(() => {
  vi.clearAllMocks();
  settingsApi.getOnboarding.mockResolvedValue({
    open: true, company: { name: 'Les Prés', email: 'a@b.fr' }, plugins: PLUGINS, pluginsSummary: 'Aucun plugin actif',
    emails: { phone: '', senderName: '', properties: [], previewStableKey: 'arrival_reminder_1d' },
  });
  settingsApi.saveOnboardingCompany.mockResolvedValue({});
  settingsApi.saveOnboardingProperty.mockResolvedValue({ id: 1 });
  settingsApi.saveOnboardingEmails.mockResolvedValue({});
  emailsApi.previewEmailDraft.mockResolvedValue({ subject: '', body: '', sample: true });
  emailsApi.getEmailReadiness.mockResolvedValue({ items: [], soonCount: 0 });
  settingsApi.completeOnboarding.mockResolvedValue({ open: false });
});

async function reachLastStep(onFullLoad) {
  render(<MemoryRouter initialEntries={['/demarrage']}><OnboardingPage onFullLoad={onFullLoad} /></MemoryRouter>);
  const next = () => fireEvent.click(screen.getByRole('button', { name: 'Suivant' }));
  await screen.findByText('Étape 1 sur 5');
  next(); await screen.findByText('Étape 2 sur 5');
  next(); await screen.findByText('Étape 3 sur 5');
  next(); await screen.findByText('Étape 4 sur 5');
  next(); await screen.findByText('Étape 5 sur 5');
}

test('rule 42: after an install that asked for it, a link of the last step loads the app at its page', async () => {
  settingsApi.saveOnboardingPlugins.mockResolvedValue({ results: [{ id: 'sas', ok: true }], pluginsSummary: '1 plugin actif', reload: true });
  const onFullLoad = vi.fn();
  await reachLastStep(onFullLoad);
  fireEvent.click(screen.getByRole('button', { name: 'Plugins : 1 plugin actif' }));
  await waitFor(() => expect(onFullLoad).toHaveBeenCalledWith('/parametres/plugins'));
  expect(settingsApi.completeOnboarding).toHaveBeenCalled();
});

test('rule 42: without a reload asked, leaving stays inside the app', async () => {
  settingsApi.saveOnboardingPlugins.mockResolvedValue({ results: [{ id: 'sas', ok: true }], pluginsSummary: '1 plugin actif', reload: false });
  const onFullLoad = vi.fn();
  await reachLastStep(onFullLoad);
  refresh.mockClear();
  fireEvent.click(screen.getByRole('button', { name: 'Plugins : 1 plugin actif' }));
  await waitFor(() => expect(settingsApi.completeOnboarding).toHaveBeenCalled());
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  expect(onFullLoad).not.toHaveBeenCalled();
});
