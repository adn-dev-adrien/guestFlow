// specs/plugins/plugin-updates-signalled.md rules 4–6: the home card opens the panel and postpones the versions it
// names; the « Plugins » entry carries the number of plugin updates.
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';

vi.mock('../../services/settingsApi', () => ({ __esModule: true, settingsApi: { getUpdates: vi.fn(), dismissUpdates: vi.fn() } }));
vi.mock('../../hooks/useAuth', () => ({ __esModule: true, useAuth: () => ({ user: { roles: ['admin'] } }) }));

import { settingsApi } from '../../services/settingsApi';
import PluginUpdatesAlert from '../PluginUpdatesAlert';
import PluginUpdatesCount from '../PluginUpdatesCount';
import { CORE_ATTENTION_SUBJECTS } from '../attentionSubjects';
import { OPEN_UPDATES_EVENT } from '../../constants/appEvents';

const ATTENTION = {
  key: 'plugin-updates', severity: 'info', count: 2, title: '2 mises à jour de plugins',
  detail: 'Saisie Airbnb 1.8.1 · Linge et blanchisserie 1.6.1', versions: { 'airbnb-intake': '1.8.1', linen: '1.6.1' },
};

test('rules 4, 5: « Voir » opens the panel, « Plus tard » posts the versions named', async () => {
  settingsApi.dismissUpdates.mockResolvedValue({});
  const opened = vi.fn();
  window.addEventListener(OPEN_UPDATES_EVENT, opened);
  render(<PluginUpdatesAlert attention={ATTENTION} />);
  expect(screen.getByText(ATTENTION.detail)).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Voir' }));
  expect(opened).toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Plus tard' }));
  expect(settingsApi.dismissUpdates).toHaveBeenCalledWith(ATTENTION.versions);
  window.removeEventListener(OPEN_UPDATES_EVENT, opened);
});

test('rule 4: the card is the one of the subject « plugin-updates »', () => {
  expect(CORE_ATTENTION_SUBJECTS['plugin-updates']).toBe(PluginUpdatesAlert);
});

test('rule 6: the number of plugin updates', async () => {
  settingsApi.getUpdates.mockResolvedValue({ pluginCount: 2 });
  render(<PluginUpdatesCount />);
  expect(await screen.findByText('2')).toBeInTheDocument();
});
