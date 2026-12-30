// specs/guest-app/guest-app-party-and-beds.md rule 43 — a change of the bed plan enables « Enregistrer » and travels in the save's payload.
import { expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SubjectScreen from '../components/SubjectScreen';
import { api } from '../services/api';
import { field, renderStudio, screen as screenOf, section } from './studioFixtures';

vi.mock('../services/api', () => ({
  api: { screen: vi.fn(), saveScreen: vi.fn(), previewScreen: vi.fn() },
}));

const SUBJECT = { type: 'lodging', slug: 'logement', label: { one: 'logement', many: 'Logements' }, icon: 'home', singleton: false, screens: [{ key: 'couchages', title: 'Couchages', icon: 'bed' }] };
const PROPS = { types: [{ value: 'double', label: 'Lit double', places: 2 }], limits: { floors: 6, rooms: 12, beds: 10, cots: 3, name: 60, note: 120 }, labels: { addRoom: 'Ajouter une chambre' } };

it('adding a room enables Save, which sends the plan', async () => {
  const descriptor = screenOf({ key: 'couchages', title: 'Couchages', sections: [section([field({ key: 'bedPlan', type: 'bedPlan', value: null, props: PROPS })], { key: 'couchages' })] });
  api.screen.mockResolvedValue(descriptor);
  api.saveScreen.mockResolvedValue({ screen: descriptor, instance: { enabled: true, stateLabel: null } });
  renderStudio(<SubjectScreen subject={SUBJECT} instance={{ id: '1', name: 'La Granja' }} screenKey="couchages" sub={null} onInstanceChange={vi.fn()} />);
  const add = await screen.findByRole('button', { name: 'Ajouter une chambre' });
  const save = screen.getByRole('button', { name: 'Enregistrer' });
  expect(save).toBeDisabled();
  await userEvent.click(add);
  expect(save).toBeEnabled();
  await userEvent.click(save);
  expect(api.saveScreen).toHaveBeenCalledWith(expect.anything(), 'couchages', { bedPlan: { floors: [{ name: '', rooms: [{ name: '', cots: 0, beds: [{ type: 'double', extra: false }] }] }] } });
});
