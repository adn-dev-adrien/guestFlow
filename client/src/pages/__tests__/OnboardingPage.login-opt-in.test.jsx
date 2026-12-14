// specs/hosting/hosting-h2-account-security.md rule 37 (audit 2026-10-27) — saving « Entreprise » never changes
// the login e-mail implicitly: an explicit « Utiliser aussi cette adresse pour se connecter », off by
// default and offered only over the bootstrap login, decides it.
import React from 'react';
import { vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

vi.mock('../../services/emailsApi', () => ({ __esModule: true, emailsApi: { getEmailReadiness: vi.fn() } }));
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

import { settingsApi } from '../../services/settingsApi';
import OnboardingPage from '../OnboardingPage';

const BOX = 'Utiliser aussi cette adresse pour se connecter';

function onboarding(canAdopt) {
  settingsApi.getOnboarding.mockResolvedValue({
    open: true, company: { name: 'Les Cabanes', email: 'contact@cabanes.fr' }, property: { id: null, existing: 0, draft: null },
    plugins: [], login: { email: 'admin@guestflow.local', canAdopt },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  settingsApi.saveOnboardingCompany.mockResolvedValue({ loginChanged: false });
});

const start = async () => {
  render(<MemoryRouter initialEntries={['/demarrage']}><OnboardingPage /></MemoryRouter>);
  await screen.findByText('Étape 1 sur 5');
};
const next = () => fireEvent.click(screen.getByRole('button', { name: 'Suivant' }));

test('rule 37: the box is offered over the bootstrap login, unticked; untouched, the login is kept', async () => {
  onboarding(true);
  await start();
  expect(screen.getByLabelText(BOX)).not.toBeChecked();
  next();
  await waitFor(() => expect(settingsApi.saveOnboardingCompany).toHaveBeenCalled());
  expect(settingsApi.saveOnboardingCompany.mock.calls[0][0].useAsLogin).toBe(false);
});

test('rule 37: ticked, the step asks the server to make it the login', async () => {
  onboarding(true);
  settingsApi.saveOnboardingCompany.mockResolvedValue({ loginEmail: 'contact@cabanes.fr', loginChanged: true });
  await start();
  fireEvent.click(screen.getByLabelText(BOX));
  fireEvent.change(screen.getByLabelText(/Mot de passe actuel/), { target: { value: 'correct horse battery' } });
  next();
  await waitFor(() => expect(settingsApi.saveOnboardingCompany).toHaveBeenCalled());
  expect(settingsApi.saveOnboardingCompany.mock.calls[0][0].useAsLogin).toBe(true);
  expect(settingsApi.saveOnboardingCompany.mock.calls[0][0].currentPassword).toBe('correct horse battery');
  expect(await screen.findByText('Connexion désormais avec contact@cabanes.fr.')).toBeInTheDocument();
});

test('rule 37: a login the owner chose is not offered to change', async () => {
  onboarding(false);
  await start();
  expect(screen.queryByLabelText(BOX)).not.toBeInTheDocument();
});

test('rule 59: the password field only exists once the box is ticked, and a refusal stays on the step', async () => {
  onboarding(true);
  settingsApi.saveOnboardingCompany.mockRejectedValue({ error: 'BAD_PASSWORD', message: 'Mot de passe incorrect.' });
  await start();
  expect(screen.queryByLabelText(/Mot de passe actuel/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByLabelText(BOX));
  fireEvent.change(screen.getByLabelText(/Mot de passe actuel/), { target: { value: 'nope' } });
  next();
  expect(await screen.findByText('Mot de passe incorrect.')).toBeInTheDocument();
  expect(screen.getByText('Étape 1 sur 5')).toBeInTheDocument();
});
