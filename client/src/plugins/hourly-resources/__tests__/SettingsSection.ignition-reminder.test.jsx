// specs/resources/resource-ignition-and-session-push.md rule 15 — « Heure du rappel d'allumage la veille » next to the VAT rate: shown with its stored time,
// saved with the card, the server's refusal said under the field.
import React, { createRef } from 'react';
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';

const api = vi.hoisted(() => ({ getPluginSettings: vi.fn(), savePluginSettings: vi.fn() }));
vi.mock('../../sdk', async () => ({ api, TimeField: (await import('../../../components/TimeField')).default }));

import SettingsSection from '../SettingsSection';

const STORED = { standaloneVatRate: '20', ignitionReminderTime: '20:00' };
const field = () => screen.getByLabelText('Heure du rappel d’allumage la veille');

beforeEach(() => { api.getPluginSettings.mockResolvedValue(STORED); });
afterEach(() => vi.clearAllMocks());

test('rule 15 — the field shows the stored time next to the VAT rate', async () => {
  render(<SettingsSection />);
  await waitFor(() => expect(field()).toHaveValue('20:00'));
  expect(screen.getByLabelText('TVA des ventes hors séjour')).toHaveValue('20');
});

test('rule 15 — a changed time makes the card dirty and is saved with both settings', async () => {
  const ref = createRef();
  const onDirtyChange = vi.fn();
  render(<SettingsSection ref={ref} onDirtyChange={onDirtyChange} />);
  await waitFor(() => expect(field()).toHaveValue('20:00'));
  fireEvent.change(field(), { target: { value: '21:30' } });
  await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true));
  api.savePluginSettings.mockResolvedValue({ ...STORED, ignitionReminderTime: '21:30' });
  await act(async () => { await ref.current.save(); });
  expect(api.savePluginSettings).toHaveBeenCalledWith('hourly-resources', { standaloneVatRate: '20', ignitionReminderTime: '21:30' });
  await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false));
});

test('rule 15 — the server\'s refusal is written under the field', async () => {
  const ref = createRef();
  render(<SettingsSection ref={ref} />);
  await waitFor(() => expect(field()).toHaveValue('20:00'));
  fireEvent.change(field(), { target: { value: '06:00' } });
  api.savePluginSettings.mockRejectedValue(Object.assign(new Error('refused'), { errors: { ignitionReminderTime: 'Heure du rappel : entre 08:00 et 23:59.' } }));
  await act(async () => { await ref.current.save().catch(() => {}); });
  expect(await screen.findByText('Heure du rappel : entre 08:00 et 23:59.')).toBeInTheDocument();
});

test('rule 15 — reset puts the stored time back', async () => {
  const ref = createRef();
  render(<SettingsSection ref={ref} />);
  await waitFor(() => expect(field()).toHaveValue('20:00'));
  fireEvent.change(field(), { target: { value: '22:00' } });
  act(() => ref.current.reset());
  expect(field()).toHaveValue('20:00');
});
