// specs/platforms/airbnb-contact-userscript.md rule 21 — the secret / install / regenerate block, shared by Booking and Airbnb.
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';

import UserscriptSettings from '../UserscriptSettings';

function setup({ initialKeySet = false, confirm = vi.fn().mockResolvedValue(true), api = {} } = {}) {
  const props = {
    intro: 'Le script envoie la page à GuestFlow.',
    scriptUrl: '/api/demo/userscript.user.js',
    initialKeySet,
    api: { createSecret: vi.fn().mockResolvedValue({ ok: true }), regenerateSecret: vi.fn().mockResolvedValue({ ok: true }), ...api },
    confirm,
  };
  render(<UserscriptSettings {...props} />);
  return props;
}

test('without a secret only « Créer le secret » is offered, and it creates it then offers the install link', async () => {
  const props = setup();
  expect(screen.queryByRole('link', { name: 'Installer le script' })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Créer le secret' }));
  expect(props.api.createSecret).toHaveBeenCalledTimes(1);
  expect(await screen.findByRole('link', { name: 'Installer le script' })).toHaveAttribute('href', '/api/demo/userscript.user.js');
  expect(screen.getByText('Secret créé. Installer le script.')).toBeInTheDocument();
});

test('a failed creation says so and keeps the button', async () => {
  setup({ api: { createSecret: vi.fn().mockRejectedValue(new Error('Accès refusé')) } });
  await userEvent.click(screen.getByRole('button', { name: 'Créer le secret' }));
  expect(await screen.findByText('Accès refusé')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Créer le secret' })).toBeInTheDocument();
});

test('with a secret, regenerating asks first and only a yes rotates it', async () => {
  const confirm = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
  const props = setup({ initialKeySet: true, confirm });
  await userEvent.click(screen.getByRole('button', { name: 'Régénérer le secret' }));
  expect(props.api.regenerateSecret).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Régénérer le secret' }));
  expect(props.api.regenerateSecret).toHaveBeenCalledTimes(1);
  expect(await screen.findByText('Secret régénéré. Réinstaller le script.')).toBeInTheDocument();
});
