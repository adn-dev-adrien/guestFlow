// specs/pricing/closures-absences-split.md rule 16 (rule 6 wording, 2026-12-25) — every row says its state at every width, as the
// first badge of its line; the heading is « En cours et à venir ».
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import SectionEntries from '../SectionEntries';

const props = { onOpen: () => {}, onDelete: () => {}, emptyTitle: 'Rien', emptyMessage: '', addLabel: 'Ajouter', onAdd: () => {} };
const entries = [
  { id: 1, label: 'Fermeture hivernale', status: 'current', detail: 'jusqu’au 1 mars', badges: [{ label: 'Estiva', status: 'neutral' }] },
  { id: 2, label: 'Travaux', status: 'upcoming', detail: 'du 3 au 5 avril' },
];

test('rule 6 — the state leads the badge line of each row, whatever the width', () => {
  render(<SectionEntries {...props} entries={entries} />);
  expect(screen.getByRole('heading', { name: 'En cours et à venir' })).toBeInTheDocument();
  const first = screen.getByRole('button', { name: 'Modifier Fermeture hivernale' });
  const badges = within(first).getAllByText(/En cours|Estiva/).map((n) => n.textContent);
  expect(badges).toEqual(['En cours', 'Estiva']);
  expect(within(screen.getByRole('button', { name: 'Modifier Travaux' })).getByText('À venir')).toBeInTheDocument();
});
