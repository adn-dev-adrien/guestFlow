// specs/hosting/public-demo-mode.md rule 20 — the login page of a demo shows its account, filled in.
import React from 'react';
import { vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

vi.mock('../../hooks/useAuth', () => ({ __esModule: true, useAuth: () => ({ login: vi.fn() }) }));
vi.mock('../../services/settingsApi', () => ({ __esModule: true, settingsApi: { getAuthOptions: vi.fn() } }));

import { settingsApi } from '../../services/settingsApi';
import LoginPage from '../LoginPage';

const page = () => render(<MemoryRouter initialEntries={['/login']}><LoginPage /></MemoryRouter>);

test('a demo shows and fills in the demo account', async () => {
  settingsApi.getAuthOptions.mockResolvedValue({ demo: true, demoCredentials: { email: 'demo@example.com', password: 'Demo-2026!' } });
  page();
  expect(await screen.findByText(/Compte de démonstration : demo@example\.com, mot de passe Demo-2026!/)).toBeInTheDocument();
  expect(screen.getByLabelText(/E-mail/)).toHaveValue('demo@example.com');
  expect(screen.getByLabelText(/^Mot de passe/)).toHaveValue('Demo-2026!');
});

test('any other instance shows an empty form', async () => {
  const answer = Promise.resolve({ forgotPassword: false });
  settingsApi.getAuthOptions.mockReturnValue(answer);
  page();
  await act(() => answer);
  expect(screen.queryByText(/Compte de démonstration/)).toBeNull();
  expect(screen.getByLabelText(/E-mail/)).toHaveValue('');
});
