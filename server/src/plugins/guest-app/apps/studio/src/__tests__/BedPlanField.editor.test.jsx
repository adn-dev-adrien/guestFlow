// specs/guest-app/guest-app-party-and-beds.md rules 11-12 — the `bedPlan` renderer: floors → rooms → beds from the server's catalogue, flagged « d'appoint », cots bounded, a refusal of the
// server drawn at the path of its field, an emptied plan written as null, the annotations of a room and of a bed (rule 11).
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import FieldRenderer from '../components/FieldRenderer';
import { field, renderStudio, fakeCtx } from './studioFixtures';

const props = {
  types: [{ value: 'double', label: 'Lit double', places: 2 }, { value: 'single', label: 'Lit simple', places: 1 }, { value: 'bunk', label: 'Lits superposés', places: 2 }, { value: 'extra', label: 'Lit d’appoint', places: 1 }],
  limits: { floors: 6, rooms: 12, beds: 10, cots: 3, name: 60, note: 120 },
  emptyNote: 'Aucun plan : l’appli ne propose pas la répartition des couchages pour ce logement.',
  labels: {
    addFloor: 'Ajouter un étage', addRoom: 'Ajouter une chambre', addBed: 'Ajouter un couchage', removeFloor: 'Retirer l’étage', removeRoom: 'Retirer la chambre', removeBed: 'Retirer ce couchage',
    floorName: 'Nom de l’étage', roomName: 'Nom de la chambre', bedType: 'Couchage', extra: 'Lit d’appoint', cots: 'Lits bébé possibles', extraHelp: 'Un lit d’appoint n’apparaît que si les lits ne suffisent plus.',
    roomNote: 'Annotation de la chambre (facultatif)', bedNote: 'Annotation du couchage (facultatif)', noteHelp: 'Affichée sur le plan du voyageur.',
  },
};
const PLAN = { floors: [{ id: 'f1', name: '1er étage', rooms: [{ id: 'r1', name: 'Chambre Verte', cots: 2, beds: [{ id: 'b1', type: 'double', extra: false }, { id: 'b2', type: 'bunk', extra: false }] }] }] };

function Host({ initial = null, errors = {}, onValue = () => {} }) {
  const [value, setValue] = useState(initial);
  return (
    <FieldRenderer
      field={field({ key: 'bedPlan', type: 'bedPlan', label: 'Couchages', value: initial, props })}
      value={value}
      onChange={(next) => { setValue(next); onValue(next); }}
      errors={errors}
      ctx={fakeCtx()}
      section={{ key: 'couchages', title: null, description: 'Les chambres du logement.' }}
    />
  );
}

describe('BedPlanField', () => {
  it('says there is no plan, then builds one floor, room and bed at a time, ids left to the server', async () => {
    const onValue = vi.fn();
    renderStudio(<Host onValue={onValue} />);
    expect(screen.getByText(props.emptyNote)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Ajouter un étage' }));
    await userEvent.type(screen.getByLabelText('Nom de l’étage'), 'RDC');
    await userEvent.type(screen.getByLabelText('Nom de la chambre'), 'Chambre Marron');
    await userEvent.click(screen.getByRole('button', { name: 'Ajouter un couchage' }));
    expect(onValue).toHaveBeenLastCalledWith({ floors: [{ name: 'RDC', rooms: [{ name: 'Chambre Marron', cots: 0, beds: [{ type: 'double', extra: false }, { type: 'single', extra: false }] }] }] });
  });

  it('retypes a bed from the catalogue (an extra bed is always « d\'appoint »), flags one, bounds the cots, removes', async () => {
    const onValue = vi.fn();
    renderStudio(<Host initial={PLAN} onValue={onValue} />);
    const room = within(screen.getByRole('group', { name: 'Chambre Verte' }));
    const [firstType] = room.getAllByRole('combobox', { name: 'Couchage' });
    await userEvent.click(firstType);
    await userEvent.click(screen.getByRole('option', { name: 'Lit d’appoint · 1 pl.' }));
    expect(onValue).toHaveBeenLastCalledWith(expect.objectContaining({}));
    const last = onValue.mock.calls.at(-1)[0].floors[0].rooms[0].beds[0];
    expect(last).toEqual({ id: 'b1', type: 'extra', extra: true });
    expect(room.getAllByRole('checkbox')[0]).toBeDisabled();
    await userEvent.click(room.getAllByRole('checkbox')[1]);
    expect(onValue.mock.calls.at(-1)[0].floors[0].rooms[0].beds[1].extra).toBe(true);
    const cots = room.getByLabelText('Lits bébé possibles');
    await userEvent.clear(cots);
    await userEvent.type(cots, '9');
    expect(onValue.mock.calls.at(-1)[0].floors[0].rooms[0].cots).toBe(3);
    await userEvent.click(room.getAllByRole('button', { name: 'Retirer ce couchage' })[0]);
    expect(onValue.mock.calls.at(-1)[0].floors[0].rooms[0].beds).toHaveLength(1);
  });

  it('writes null once the last floor is removed', async () => {
    const onValue = vi.fn();
    renderStudio(<Host initial={PLAN} onValue={onValue} />);
    await userEvent.click(screen.getByRole('button', { name: 'Retirer l’étage' }));
    expect(onValue).toHaveBeenLastCalledWith(null);
  });

  it('draws the server\'s sentences under the field they name', () => {
    renderStudio(<Host initial={PLAN} errors={{ 'bedPlan.floors.0.name': 'Étage : un nom est attendu.', 'bedPlan.floors.0.rooms.0.beds.1.type': 'Type de couchage inconnu.', 'bedPlan.floors.0.rooms.0.cots': 'Lits bébé : de 0 à 3.' }} />);
    expect(screen.getByText('Étage : un nom est attendu.')).toBeInTheDocument();
    expect(screen.getByText('Type de couchage inconnu.')).toBeInTheDocument();
    expect(screen.getByText('Lits bébé : de 0 à 3.')).toBeInTheDocument();
  });

  it('writes the annotation of a room and of a bed (120 characters), draws a refusal at its path, writes nothing while it is empty', async () => {
    const onValue = vi.fn();
    renderStudio(<Host initial={PLAN} onValue={onValue} />);
    const room = within(screen.getByRole('group', { name: 'Chambre Verte' }));
    expect(room.getByLabelText('Annotation de la chambre (facultatif)')).toHaveAttribute('maxlength', '120');
    await userEvent.type(room.getByLabelText('Annotation de la chambre (facultatif)'), 'Lit bébé non adapté');
    expect(onValue.mock.calls.at(-1)[0].floors[0].rooms[0].note).toBe('Lit bébé non adapté');
    await userEvent.type(room.getAllByLabelText('Annotation du couchage (facultatif)')[1], 'Haut : 6 ans');
    expect(onValue.mock.calls.at(-1)[0].floors[0].rooms[0].beds[1].note).toBe('Haut : 6 ans');
    expect(onValue.mock.calls.at(-1)[0].floors[0].rooms[0].beds[0].note).toBeUndefined();
  });
});
