// specs/platforms/mail-intake-on-ical-arrival.md rules 4, 6 — the hours field exists only while the plugin declares `pollEveryHours`.
import React, { createRef } from 'react';
import { render, screen, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';

const api = vi.hoisted(() => ({ getPluginSettings: vi.fn(), savePluginSettings: vi.fn(), getProperties: vi.fn() }));
vi.mock('../coreApi', () => ({ api }));

import MailIntakeSettings from '../MailIntakeSettings';

const SETTINGS = { senderAddress: 'a@b.test', imapHost: '', imapPort: '993', autoApply: '1', senderDomains: '', trustedAuthservId: '' };

async function setup(settings) {
  api.getPluginSettings.mockResolvedValue({ ...settings });
  api.savePluginSettings.mockImplementation(async (id, body) => body);
  const ref = createRef();
  render(<MailIntakeSettings ref={ref} plugin="demo" intro="x" getMailbox={vi.fn().mockResolvedValue({})} testMailbox={vi.fn()} runPass={vi.fn()} />);
  await userEvent.type(await screen.findByLabelText('Expéditeur des e-mails'), 'x');
  await act(() => ref.current.save());
  return api.savePluginSettings.mock.lastCall[1];
}

test('not declared: no field, and the key is not sent', async () => {
  const sent = await setup(SETTINGS);
  expect(screen.queryByLabelText('Relève toutes les (heures)')).toBeNull();
  expect('pollEveryHours' in sent).toBe(false);
});

test('declared: the field is shown and its value sent', async () => {
  const sent = await setup({ ...SETTINGS, pollEveryHours: '3' });
  expect(screen.getByLabelText('Relève toutes les (heures)')).toHaveValue(3);
  expect(sent.pollEveryHours).toBe('3');
});
