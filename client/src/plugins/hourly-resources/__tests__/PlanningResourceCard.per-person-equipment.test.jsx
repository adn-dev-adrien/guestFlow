// specs/resources/per-person-equipment.md rule 22 — the planning card says what to prepare: « 3 peignoirs » (the article's own name, in the plural), only above 0.
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { MemoryRouter } from 'react-router';
import PlanningResourceCard from '../PlanningResourceCard';
import { prepareText } from '../equipmentWords';

vi.mock('../../../services/calendarApi', () => ({ calendarApi: { setPlanningResourceCardDone: vi.fn() } }));
vi.mock('../../../components/DialogProvider', () => ({ useToast: () => ({ showError: vi.fn() }) }));

const SESSION = {
  reservationId: 7, resourceId: 2, name: 'Bain nordique', date: '2099-10-10', start: '15:00', end: '16:00', kind: 'session', done: false, clientName: 'Martin',
};
const card = (item) => render(<MemoryRouter><PlanningResourceCard entry={{ key: 'k', time: '15:00', kind: 'session', item }} reload={vi.fn()} /></MemoryRouter>);

test('rule 22 — a hosted session shows its typed count', () => {
  card({ ...SESSION, equipment: { label: 'Peignoir', count: 3 } });
  fireEvent.click(screen.getByRole('button', { expanded: false }));
  expect(screen.getByText('3 peignoirs')).toBeInTheDocument();
});

test('rule 22 — nothing to prepare, nothing shown', () => {
  card({ ...SESSION });
  expect(screen.queryByText(/peignoir/i)).not.toBeInTheDocument();
});

test('rule 22 — an outside booking shows the whole party to hand out', () => {
  render(<MemoryRouter><PlanningResourceCard entry={{ key: 'rb', time: '18:00', kind: 'booking', item: {
    id: 5, resourceName: 'Bain', startTime: '18:00', endTime: '19:00', displayName: 'Dupont', paid: false, equipment: { label: 'Peignoir', count: 4 },
  } }} reload={vi.fn()} /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { expanded: false }));
  expect(screen.getByText('4 peignoirs')).toBeInTheDocument();
});

test('rule 22 — the words follow the article: singular for one, no hard-coded name, empty at 0', () => {
  expect(prepareText({ label: 'Serviette', count: 1 })).toBe('1 serviette');
  expect(prepareText({ label: 'Serviette', count: 2 })).toBe('2 serviettes');
  expect(prepareText({ label: 'Peignoir', count: 0 })).toBe('');
  expect(prepareText(null)).toBe('');
});
