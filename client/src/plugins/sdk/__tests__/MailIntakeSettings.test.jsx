// specs/plugins/sdk-mail-intake-base.md §4.2 — the settings card shared by the mail-intake plugins.
import React, { createRef } from 'react';
import { render, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';

const api = vi.hoisted(() => ({ getPluginSettings: vi.fn(), savePluginSettings: vi.fn(), getProperties: vi.fn() }));
vi.mock('../coreApi', () => ({ api }));

import MailIntakeSettings from '../MailIntakeSettings';

const SETTINGS = { senderAddress: 'a@b.test', imapHost: '', imapPort: '993', pollEveryHours: '3', things: '{}', autoApply: '1', senderDomains: '', trustedAuthservId: '' };

function setup(extra = {}) {
  const props = {
    plugin: 'demo-intake',
    title: 'Saisie démo',
    intro: 'Les mails démo remplissent la fiche.',
    mappingKey: 'things',
    getMailbox: vi.fn().mockResolvedValue({ user: 'me@x.test', host: 'imap.x.test', hasPassword: true, lastRunAt: null }),
    testMailbox: vi.fn().mockResolvedValue({ ok: true }),
    runPass: vi.fn().mockResolvedValue({ read: 2, applied: 1 }),
    renderMapping: ({ map, setEntry, properties }) => properties.map((p) => (
      <input key={p.id} aria-label={`entry-${p.id}`} value={map[p.id] || ''} onChange={(e) => setEntry(p.id, e.target.value)} />
    )),
    onDirtyChange: vi.fn(),
    ...extra,
  };
  const ref = createRef();
  render(<MailIntakeSettings ref={ref} {...props} />);
  return { props, ref };
}

beforeEach(() => {
  api.getPluginSettings.mockResolvedValue({ ...SETTINGS });
  api.getProperties.mockResolvedValue([{ id: 1, name: 'Gîte un' }]);
});
afterEach(() => vi.clearAllMocks());

test('shows the title, the intro and the mailbox read', async () => {
  setup();
  expect(await screen.findByText('Saisie démo')).toBeInTheDocument();
  expect(await screen.findByText(/Les mails démo remplissent la fiche\. Boîte lue : me@x\.test/)).toBeInTheDocument();
});

test('editing a mapping entry makes the card dirty; save sends the fields with the mapping key and clears the state', async () => {
  const { props, ref } = setup();
  await userEvent.type(await screen.findByLabelText('entry-1'), '42');
  await waitFor(() => expect(props.onDirtyChange).toHaveBeenLastCalledWith(true));
  expect(ref.current.isDirty()).toBe(true);
  api.savePluginSettings.mockResolvedValue({ ...SETTINGS, things: '{"1":"42"}' });
  await act(() => ref.current.save());
  expect(api.savePluginSettings).toHaveBeenCalledWith('demo-intake', { ...SETTINGS, things: '{"1":"42"}' });
  await waitFor(() => expect(props.onDirtyChange).toHaveBeenLastCalledWith(false));
});

test('emptying an entry removes it from the map; reset drops the draft', async () => {
  const { ref } = setup();
  const field = await screen.findByLabelText('entry-1');
  await userEvent.type(field, '7');
  await userEvent.clear(field);
  expect(ref.current.isDirty()).toBe(false);
  await userEvent.type(field, '8');
  act(() => ref.current.reset());
  await waitFor(() => expect(screen.getByLabelText('entry-1')).toHaveValue(''));
});

test('a refused save shows the error under the mapping and rethrows', async () => {
  const { ref } = setup();
  await userEvent.type(await screen.findByLabelText('entry-1'), '9');
  api.savePluginSettings.mockRejectedValue(Object.assign(new Error('refused'), { errors: { things: 'Logement inconnu.' } }));
  await act(async () => { await expect(ref.current.save()).rejects.toThrow('refused'); });
  expect(await screen.findByText('Logement inconnu.')).toBeInTheDocument();
});

test('« Relever maintenant » prints the pass summary, with and without needs_rent; « Tester la connexion » says the outcome', async () => {
  const { props } = setup();
  await userEvent.click(await screen.findByRole('button', { name: 'Relever maintenant' }));
  expect(await screen.findByText('2 nouveau(x) mail(s), 1 fiche(s) remplie(s).')).toBeInTheDocument();
  props.runPass.mockResolvedValue({ read: 1, applied: 1, needs_rent: 2 });
  await userEvent.click(screen.getByRole('button', { name: 'Relever maintenant' }));
  expect(await screen.findByText('1 nouveau(x) mail(s), 3 fiche(s) remplie(s) dont 2 avec le loyer à choisir.')).toBeInTheDocument();
  props.testMailbox.mockResolvedValue({ ok: false, error: 'Mot de passe refusé' });
  await userEvent.click(screen.getByRole('button', { name: 'Tester la connexion' }));
  expect(await screen.findByText('Échec : Mot de passe refusé')).toBeInTheDocument();
});
