// specs/guest-app/guest-bath-session-move.md rule 8 — a save answered 409 SESSION_MOVE_LOCKED opens the existing confirmation (« Déplacer quand même » / « Annuler »):
// confirmed, the same save goes again carrying `confirmHeatingMove: true`; cancelled, nothing is sent again and the form stays as it was.
import React from 'react';
import { vi } from 'vitest';
import { screen, waitFor, fireEvent } from '@testing-library/react';

vi.setConfig({ testTimeout: 30000 });

const dialogs = { alert: vi.fn(), confirm: vi.fn(), prompt: vi.fn() };

vi.mock('../../api', () => {
  const calls = {};
  const handler = {
    get(_t, name) {
      if (name === '__esModule') return false;
      if (!calls[name]) calls[name] = vi.fn(async () => ([]));
      return calls[name];
    },
  };
  return { __esModule: true, default: new Proxy({}, handler) };
});
vi.mock('../../components/DialogProvider', () => ({
  __esModule: true,
  useAppDialogs: () => dialogs,
  useToast: () => ({ showSuccess: vi.fn(), showError: vi.fn() }),
}));
vi.mock('../../hooks/useAuth', () => ({
  __esModule: true,
  default: () => ({ user: { id: 1, roles: ['admin'] } }),
  useAuth: () => ({ user: { id: 1, roles: ['admin'] } }),
}));
vi.mock('../../hooks/usePlugins', () => ({ usePlugin: () => false, usePlugins: () => ({ plugins: [], isActive: () => false }) }));

import api from '../../api';
import { FICHE, mockFiche, openFiche } from './refundedLineFixtures';

const locked = () => Object.assign(new Error('Le bain est déjà en chauffe : l’heure ne peut plus être changée.'), { code: 'SESSION_MOVE_LOCKED', status: 409 });
const edit = async () => {
  fireEvent.change(await screen.findByLabelText(/^Notes/i), { target: { value: 'x' } });
  fireEvent.click(await screen.findByRole('button', { name: 'Enregistrer' }));
};

test('confirmed: the save goes again with confirmHeatingMove, the first one carried none', async () => {
  mockFiche(api);
  api.getReservation.mockResolvedValue(FICHE);
  api.updateReservation.mockRejectedValueOnce(locked()).mockResolvedValue({});
  dialogs.confirm.mockResolvedValue(true);
  openFiche();
  await edit();
  await waitFor(() => expect(api.updateReservation).toHaveBeenCalledTimes(2));
  expect(api.updateReservation.mock.calls[0][1].confirmHeatingMove).toBeUndefined();
  expect(api.updateReservation.mock.calls[1][1].confirmHeatingMove).toBe(true);
  expect(dialogs.confirm.mock.calls.at(-1)[0]).toMatchObject({ confirmLabel: 'Déplacer quand même', cancelLabel: 'Annuler' });
});

test('cancelled: nothing is sent again and the typed note is still there', async () => {
  vi.clearAllMocks();
  mockFiche(api);
  api.getReservation.mockResolvedValue(FICHE);
  api.updateReservation.mockRejectedValueOnce(locked()).mockResolvedValue({});
  dialogs.confirm.mockResolvedValue(false);
  openFiche();
  await edit();
  await waitFor(() => expect(dialogs.confirm).toHaveBeenCalled());
  expect(api.updateReservation).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText(/^Notes/i)).toHaveValue('x');
});
