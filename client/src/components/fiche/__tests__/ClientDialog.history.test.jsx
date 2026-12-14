import React, { useState } from 'react';
import { vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// specs/resources/outside-booking-client-record.md rule 18 — « Modifier le client » ends with the record's history, in edit mode only, folded: nothing is read until « Voir historique ».

vi.mock('../../../services/clientsApi', () => ({ __esModule: true, clientsApi: { getClientHistory: vi.fn(), parseClientContact: vi.fn() } }));
vi.mock('../../../hooks/usePostalCodeCities', () => ({ __esModule: true, default: () => [] }));

import { clientsApi } from '../../../services/clientsApi';
import ClientDialog from '../ClientDialog';
import { EMPTY_CLIENT } from '../../../utils/clientDraft';

const RECORD = { ...EMPTY_CLIENT, id: 5, firstName: 'Anne', lastName: 'Durand', email: 'anne@example.test' };
const ENTRIES = [
  {
    id: 2, eventType: 'update', title: 'Modification', source: 'À la main · Adrien Jouve', createdAt: '2026-12-09 09:00:00', changes: [{ field: 'phone', label: 'Téléphone', kind: 'added', fromText: null, toText: '0612345678' }], // date-literal-ok: rendered as given
  },
  {
    id: 1, eventType: 'create', title: 'Création', source: 'À la main', createdAt: '2026-12-01 09:00:00', changes: [{ field: 'name', label: 'Prénom / Nom', kind: 'added', fromText: null, toText: 'Anne Durand' }], // date-literal-ok: rendered as given
  },
];

function Harness({ mode, initial = RECORD }) {
  const [form, setForm] = useState(initial);
  return <ClientDialog open mode={mode} form={form} setForm={setForm} onClose={() => {}} onSubmit={() => {}} />;
}

beforeEach(() => { clientsApi.getClientHistory.mockReset(); clientsApi.getClientHistory.mockResolvedValue({ entries: ENTRIES }); });

test('edit mode: the history is there, folded, and nothing is fetched until it is opened', async () => {
  render(<Harness mode="edit" />);
  expect(screen.getByText('Historique des modifications')).toBeInTheDocument();
  expect(screen.queryByText('À la main · Adrien Jouve')).toBeNull();
  expect(clientsApi.getClientHistory).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Voir historique' }));
  expect(clientsApi.getClientHistory).toHaveBeenCalledWith(5);
  expect(await screen.findByText('À la main · Adrien Jouve')).toBeInTheDocument();
  const titles = screen.getAllByText(/^(Modification|Création)$/).map((node) => node.textContent);
  expect(titles).toEqual(['Modification', 'Création']);
});

test('an empty history says so', async () => {
  clientsApi.getClientHistory.mockResolvedValue({ entries: [] });
  render(<Harness mode="edit" />);
  await userEvent.click(screen.getByRole('button', { name: 'Voir historique' }));
  await waitFor(() => expect(screen.getByText('Aucune modification enregistrée.')).toBeInTheDocument());
});

test('the creation dialog has no history', () => {
  render(<Harness mode="create" initial={{ ...EMPTY_CLIENT }} />);
  expect(screen.queryByText('Historique des modifications')).toBeNull();
});

test('a client still to be created (an edit with no id) has no history either', () => {
  render(<Harness mode="edit" initial={{ ...RECORD, id: undefined }} />);
  expect(screen.queryByText('Historique des modifications')).toBeNull();
});
