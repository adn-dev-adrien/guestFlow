// specs/guest-app/guest-app-party-and-beds.md rule 42 — no floor shown until there is a second one.
import { useState } from 'react';
import { expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import BedPlanField from '../components/fields/BedPlanField';
import { renderStudio } from './studioFixtures';

const FIELD = {
  key: 'bedPlan',
  props: {
    types: [{ value: 'double', label: 'Lit double', places: 2 }],
    limits: { floors: 6, rooms: 12, beds: 10, cots: 3, name: 60, note: 120 },
    emptyNote: 'Aucun plan',
    labels: { addRoom: 'Ajouter une chambre', addFloor: 'Ajouter un étage', removeFloor: 'Retirer l’étage', floorName: 'Nom de l’étage' },
  },
};

function Host({ initial = null }) {
  const [value, setValue] = useState(initial);
  return <BedPlanField field={FIELD} value={value} onChange={setValue} section={{ key: 'couchages' }} />;
}

it('offers a room first, then a floor, and asks both names only from two floors', async () => {
  renderStudio(<Host />);
  expect(screen.queryByRole('button', { name: 'Ajouter un étage' })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Ajouter une chambre' }));
  expect(screen.queryByLabelText('Nom de l’étage')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Retirer l’étage' })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Ajouter un étage' }));
  expect(screen.getAllByLabelText('Nom de l’étage')).toHaveLength(2);
  await userEvent.click(screen.getAllByRole('button', { name: 'Retirer l’étage' })[1]);
  expect(screen.queryByLabelText('Nom de l’étage')).toBeNull();
});

it('a single floor left without a room is no plan', async () => {
  const room = { name: 'Verte', cots: 0, beds: [] };
  renderStudio(<Host initial={{ floors: [{ name: 'Grenier', rooms: [] }, { name: 'RDC', rooms: [room] }] }} />);
  await userEvent.click(screen.getAllByRole('button', { name: 'Retirer l’étage' })[1]);
  expect(screen.getByText('Aucun plan')).toBeInTheDocument();
});
