// server-test-isolation.md rule 11 — a « nothing shown » check first waits for the answer that could show it.
import React from 'react';
import { render, screen, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';

import SettingsGateAccessSection from '../SettingsGateAccessSection';

// specs/guest-app/gate-access-sowel-connector.md §3.6 rule 29 — the card says whether Sowel reads the list,
// when it last did, how many keys it created. Rules 29b-29c — it hands the admin the three values the
// plugin needs, the two secrets masked until « Afficher ».

vi.mock('../../../services/settingsApi', () => ({ settingsApi: { getGateConnector: vi.fn(), getGateConnectorSecrets: vi.fn() } }));

import { settingsApi } from '../../../services/settingsApi';

const state = (over = {}) => ({
  configured: true,
  lastReadAt: '2026-09-27T09:15:00.000Z',
  stale: false,
  keysCreated: 3,
  secretsFile: 'server/.env.local',
  secretNames: ['GATE_API_KEY', 'GATE_SIGNING_SECRET'],
  ...over,
});

const secrets = (over = {}) => ({
  address: { value: 'https://guestflow.adn-dev.fr', source: 'setting' },
  apiKey: 'the-api-key',
  signingSecret: 'the-signing-secret',
  ...over,
});

beforeEach(() => {
  vi.mocked(settingsApi.getGateConnector).mockReset();
  vi.mocked(settingsApi.getGateConnectorSecrets).mockReset();
  settingsApi.getGateConnectorSecrets.mockResolvedValue(secrets());
});

test('says Sowel reads, since when, and how many keys it created', async () => {
  settingsApi.getGateConnector.mockResolvedValue(state());
  render(<SettingsGateAccessSection />);

  expect(await screen.findByText('Sowel lit les clés')).toBeTruthy();
  expect(screen.getByText('3')).toBeTruthy();
  expect(screen.getByText(/11:15/)).toBeTruthy(); // 09:15 UTC = 11:15 in Paris in September
});

test('shows the address, and the two secrets masked until « Afficher »', async () => {
  settingsApi.getGateConnector.mockResolvedValue(state());
  const { container } = render(<SettingsGateAccessSection />);

  expect(await screen.findByText('Adresse de GuestFlow')).toBeTruthy();
  expect(screen.getByText('Clé d’accès')).toBeTruthy();
  expect(screen.getByText('Secret de signature')).toBeTruthy();
  expect(screen.getByText('https://guestflow.adn-dev.fr')).toBeTruthy();
  expect(container.textContent).not.toContain('the-api-key');
  // Review 2026-10-18: no variable name, no server path shown to the owner.
  expect(container.textContent).not.toMatch(/GATE_API_KEY|GATE_SIGNING_SECRET|\.env\.local/);
  expect(container.textContent).not.toContain('the-signing-secret');

  await userEvent.click(screen.getByRole('button', { name: 'Afficher — Clé d’accès' }));
  expect(screen.getByText('the-api-key')).toBeTruthy();
  expect(container.textContent).not.toContain('the-signing-secret');
});

test('« Copier » copies a secret without revealing it', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  settingsApi.getGateConnector.mockResolvedValue(state());
  const { container } = render(<SettingsGateAccessSection />);

  await userEvent.click(await screen.findByRole('button', { name: 'Copier — Secret de signature' }));
  expect(writeText).toHaveBeenCalledWith('the-signing-secret');
  expect(container.textContent).not.toContain('the-signing-secret');
});

test('says when the address is only deduced from the browser', async () => {
  settingsApi.getGateConnector.mockResolvedValue(state());
  settingsApi.getGateConnectorSecrets.mockResolvedValue(secrets({ address: { value: 'http://localhost:4000', source: 'request' } }));
  render(<SettingsGateAccessSection />);
  expect(await screen.findByText(/Adresse déduite de ce navigateur/)).toBeTruthy();
});

test('a read older than 3 hours is not « Sowel lit les clés »', async () => {
  settingsApi.getGateConnector.mockResolvedValue(state({ stale: true }));
  render(<SettingsGateAccessSection />);
  expect(await screen.findByText('Sowel ne lit plus')).toBeTruthy();
  expect(screen.queryByText('Sowel lit les clés')).toBeNull();
});

test('tells « configured » apart from « Sowel has already read »', async () => {
  settingsApi.getGateConnector.mockResolvedValue(state({ lastReadAt: null, keysCreated: 0 }));
  render(<SettingsGateAccessSection />);
  expect(await screen.findByText('Jamais lu par Sowel')).toBeTruthy();
  expect(screen.getByText('jamais')).toBeTruthy();
});

test('says « Non configuré » when a secret is missing', async () => {
  settingsApi.getGateConnector.mockResolvedValue(state({ configured: false, lastReadAt: null }));
  render(<SettingsGateAccessSection />);
  expect(await screen.findByText('Non configuré')).toBeTruthy();
});

test('stays silent when the server does not answer', async () => {
  settingsApi.getGateConnector.mockRejectedValue(new Error('boom'));
  const { container } = render(<SettingsGateAccessSection />);
  await act(() => settingsApi.getGateConnector.mock.results.at(-1).value.catch(() => {}));
  expect(container.textContent).toBe('');
});
