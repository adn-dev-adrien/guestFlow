// specs/plugins/sdk-mail-intake-base.md rule 18 — the card never reports a reading that did not happen: the last pass's reason shows as a warning, « Boîte lue » only with a password, the day is the local one.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';

const api = vi.hoisted(() => ({ getPluginSettings: vi.fn(), savePluginSettings: vi.fn(), getProperties: vi.fn() }));
vi.mock('../coreApi', () => ({ api }));

import MailIntakeSettings from '../MailIntakeSettings';

const SETTINGS = { senderAddress: 'a@b.test', imapHost: '', imapPort: '993', pollEveryHours: '3', things: '{}', autoApply: '1', senderDomains: '', trustedAuthservId: '' };

function setup(mailbox) {
  api.getPluginSettings.mockResolvedValue({ ...SETTINGS });
  api.getProperties.mockResolvedValue([]);
  render(<MailIntakeSettings plugin="demo" title="Saisie démo" intro="Intro." getMailbox={vi.fn().mockResolvedValue(mailbox)} testMailbox={vi.fn()} runPass={vi.fn()} />);
}

test('a pass that read nothing shows its reason instead of « Dernière relève »', async () => {
  // date-literal-ok: a stored stamp, nothing is compared with today
  setup({ user: 'me@x.test', hasPassword: true, lastRunAt: '2026-12-25T21:43:00.000Z', lastOutcome: 'Aucun logement relié à un numéro de gîte' });
  expect(await screen.findByText('Aucune relève : aucun logement relié à un numéro de gîte.')).toBeInTheDocument();
  expect(screen.queryByText(/Dernière relève/)).toBeNull();
});

test('without a mailbox password the card does not claim to read a box', async () => {
  setup({ user: 'me@x.test', hasPassword: false, lastRunAt: null, lastOutcome: 'Boîte mail non configurée' });
  expect(await screen.findByText('Aucune relève : boîte mail non configurée.')).toBeInTheDocument();
  expect(screen.queryByText(/Boîte lue/)).toBeNull();
});

test('a good pass says the local day and hour', async () => {
  const at = new Date(2026, 11, 25, 0, 30);
  setup({ user: 'me@x.test', hasPassword: true, lastRunAt: at.toISOString(), lastOutcome: '' });
  expect(await screen.findByText('Dernière relève le 25/12/2026 à 00:30.')).toBeInTheDocument();
  expect(screen.getByText(/Boîte lue : me@x\.test/)).toBeInTheDocument();
});
