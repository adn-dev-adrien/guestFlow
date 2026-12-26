// specs/settings/settings-rationalization.md rule 45 — the company address is a multiline field in the start assistant:
// its line break shows and survives a save.
import React from 'react';
import { vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

vi.mock('../../services/emailsApi', () => ({ __esModule: true, emailsApi: { getEmailReadiness: vi.fn() } }));
vi.mock('../../services/settingsApi', () => ({
  __esModule: true, settingsApi: { getOnboarding: vi.fn(), saveOnboardingCompany: vi.fn() },
}));
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ refresh: vi.fn() }) }));

import { settingsApi } from '../../services/settingsApi';
import OnboardingPage from '../OnboardingPage';

test('rule 45: the address keeps its line break', async () => {
  settingsApi.getOnboarding.mockResolvedValue({
    open: true, company: { name: 'Les Cabanes', address: '215 Côte\n07290 SATILLIEU' }, property: { id: null, existing: 0, draft: null },
    plugins: [], login: { email: 'a@b.fr', canAdopt: false },
  });
  settingsApi.saveOnboardingCompany.mockResolvedValue({ loginChanged: false });
  render(<MemoryRouter initialEntries={['/demarrage']}><OnboardingPage /></MemoryRouter>);
  await screen.findByText('Étape 1 sur 5');
  const field = screen.getByLabelText('Adresse');
  expect(field.tagName).toBe('TEXTAREA');
  expect(field.value).toBe('215 Côte\n07290 SATILLIEU');
  fireEvent.click(screen.getByRole('button', { name: 'Suivant' }));
  await waitFor(() => expect(settingsApi.saveOnboardingCompany.mock.calls[0][0].address).toBe('215 Côte\n07290 SATILLIEU'));
});
