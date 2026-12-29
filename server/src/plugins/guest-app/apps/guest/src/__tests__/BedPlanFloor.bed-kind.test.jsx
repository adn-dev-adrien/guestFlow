// specs/guest-app/guest-app-party-and-beds.md rule 44 — the kind of a bed is written in full and stays once the bed is taken; the notes hold one row of the room, so neighbouring rooms share theirs.
import { render, screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import BedPlanFloor from '../components/BedPlanFloor';
import { bed } from './bedPlanFixtures';

const room = { id: 'r', name: 'Chambre Verte', cots: 1, note: 'Sous les toits', beds: [bed('b', 'bunk', false, 'Lit du haut à partir de 6 ans'), bed('e', 'extra')] };

test('rule 44: « superposés », « appoint » and « bébé » in full, on free and taken beds; a room is always three rows', () => {
  const draw = (occ) => <BedPlanFloor floor={{ rooms: [room, { ...room, id: 's', name: 'Chambre Rose', note: null, beds: [bed('d', 'double')] }] }} occ={occ} cots={{ r: 1 }} showExtra onTap={() => {}} />;
  const { container, rerender } = render(draw({}));
  for (const occ of [{}, { b: 2, e: 1 }]) {
    rerender(draw(occ));
    for (const word of ['superposés', 'appoint', 'bébé']) expect(screen.getByText(word)).toBeInTheDocument();
    expect([...container.querySelectorAll('.bedroom')].map((r) => r.children.length)).toEqual([3, 3]);
  }
});
