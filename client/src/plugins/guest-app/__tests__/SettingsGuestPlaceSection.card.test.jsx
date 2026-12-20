// specs/settings/settings-fewer-fields.md rule 6 — « Venir au domaine » (the name of the route) and « Contacts des clients » sit on the plugin page,
// read and saved through the core settings; only the fields that changed are sent, and the server's refusals show under their field.
import React, { createRef } from 'react';
import { MemoryRouter } from 'react-router';
import { act, render, screen, waitFor, fireEvent } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';

const api = vi.hoisted(() => ({ getSettings: vi.fn(), updateSettings: vi.fn() }));
vi.mock('../../sdk', async (importOriginal) => ({ ...(await importOriginal()), api }));

import SettingsGuestPlaceSection from '../SettingsGuestPlaceSection';

const COMPANY = { arrivalName: 'Domaine Solio', guestContacts: [{ name: 'Sophie', role: '', phone: '', whatsapp: '', email: '' }] };
const renderCard = (props) => render(<MemoryRouter><SettingsGuestPlaceSection {...props} /></MemoryRouter>);

beforeEach(() => {
  api.getSettings.mockReset().mockResolvedValue({ company: COMPANY });
  api.updateSettings.mockReset().mockImplementation(async (payload) => ({ company: { ...COMPANY, ...payload.company } }));
});

test('shows the stored name and contacts, points to Établissement for the position, and stays clean until edited', async () => {
  const onDirty = vi.fn();
  renderCard({ onDirtyChange: onDirty });
  await waitFor(() => expect(screen.getByLabelText('Nom dans la navigation')).toHaveValue('Domaine Solio'));
  expect(screen.getByText('Contacts des clients')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Établissement' })).toHaveAttribute('href', '/settings/etablissement');
  expect(onDirty).toHaveBeenLastCalledWith(false);
  fireEvent.change(screen.getByLabelText('Nom dans la navigation'), { target: { value: 'Autre' } });
  expect(onDirty).toHaveBeenLastCalledWith(true);
});

test('the page bar saves only the changed field through the core settings', async () => {
  const ref = createRef();
  renderCard({ ref });
  await waitFor(() => expect(screen.getByLabelText('Nom dans la navigation')).toHaveValue('Domaine Solio'));
  fireEvent.change(screen.getByLabelText('Nom dans la navigation'), { target: { value: 'Autre' } });
  await act(async () => { await ref.current.save(); });
  expect(api.updateSettings).toHaveBeenCalledWith({ company: { arrivalName: 'Autre' } });
  expect(ref.current.isDirty()).toBe(false);
});

test('a contact added is saved as the list; a refusal is drawn under its row and keeps the draft; reset restores the saved values', async () => {
  const refusal = Object.assign(new Error('refused'), { errors: { 'guestContacts.1.name': 'Nom obligatoire.' } });
  api.updateSettings.mockRejectedValue(refusal);
  const ref = createRef();
  renderCard({ ref });
  await waitFor(() => expect(screen.getByLabelText('Nom dans la navigation')).toHaveValue('Domaine Solio'));
  fireEvent.click(await screen.findByRole('button', { name: 'Ajouter un contact' }));
  await act(async () => { await expect(ref.current.save()).rejects.toBe(refusal); });
  expect(api.updateSettings.mock.calls[0][0].company.guestContacts).toHaveLength(2);
  expect(screen.getByText('Nom obligatoire.')).toBeInTheDocument();
  act(() => ref.current.reset());
  expect(ref.current.isDirty()).toBe(false);
  expect(screen.queryByText('Nom obligatoire.')).not.toBeInTheDocument();
});
