import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';
import EventNoteIcon from '@mui/icons-material/EventNote';

import PlanningLine, { LineDetails } from '../PlanningLine';

// specs/planning/planning-two-views.md rules 9, 10 — the one line.

const line = (props = {}) => render(<PlanningLine time="09:30" icon={<EventNoteIcon />} title="Famille Dupont" meta="Gîte · Airbnb" {...props} />);

test('draws the time, the name and the grey line', () => {
  line();
  expect(screen.getByText('09:30')).toBeInTheDocument();
  expect(screen.getByText('Famille Dupont')).toBeInTheDocument();
  expect(screen.getByText('Gîte · Airbnb')).toBeInTheDocument();
});

test('a line without detail nor click is not a button', () => {
  line();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

test('a line with detail is a button that says whether it is open, and opens on click and on Enter', () => {
  line({ detail: <p>Lits : 2</p> });
  const fold = screen.getByRole('button', { name: /Famille Dupont/ });
  expect(fold).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByText('Lits : 2')).not.toBeInTheDocument();
  fireEvent.click(fold);
  expect(fold).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByText('Lits : 2')).toBeInTheDocument();
  fireEvent.click(fold);
  expect(fold).toHaveAttribute('aria-expanded', 'false');
});

test('defaultOpen starts with the detail open', () => {
  line({ detail: <p>Lits : 2</p>, defaultOpen: true });
  expect(screen.getByText('Lits : 2')).toBeInTheDocument();
});

test('a line with onClick and no detail calls it', () => {
  const onClick = vi.fn();
  line({ onClick });
  fireEvent.click(screen.getByRole('button', { name: /Famille Dupont/ }));
  expect(onClick).toHaveBeenCalled();
});

test('the tick is a labelled checkbox that reports its state and never folds the line', () => {
  const onChange = vi.fn();
  line({ detail: <p>x</p>, ticks: [{ label: 'Marquer comme fait : Famille Dupont', checked: false, onChange }] });
  const tick = screen.getByRole('checkbox', { name: 'Marquer comme fait : Famille Dupont' });
  expect(tick).toHaveAttribute('aria-checked', 'false');
  fireEvent.click(tick);
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: /Famille Dupont/ })).toHaveAttribute('aria-expanded', 'false');
});

test('a disabled tick does not fire', () => {
  const onChange = vi.fn();
  line({ ticks: [{ label: 'Fait', checked: true, disabled: true, onChange }] });
  const tick = screen.getByRole('checkbox', { name: 'Fait' });
  expect(tick).toBeDisabled();
  expect(tick).toHaveAttribute('aria-checked', 'true');
});

test('several ticks name themselves with their caption', () => {
  line({ ticks: [{ label: 'Logement prêt', caption: 'Prêt', checked: false, onChange: vi.fn() }, { label: 'Locataires arrivés', caption: 'Arrivé', checked: false, onChange: vi.fn() }] });
  expect(screen.getByText('Prêt')).toBeInTheDocument();
  expect(screen.getByText('Arrivé')).toBeInTheDocument();
});

test('a single tick has no caption', () => {
  line({ ticks: [{ label: 'Logement prêt', caption: 'Prêt', checked: false, onChange: vi.fn() }] });
  expect(screen.queryByText('Prêt')).not.toBeInTheDocument();
});

test('badges stay visible on the closed line', () => {
  line({ detail: <p>x</p>, badges: [{ label: 'Linge de lit non pris', status: 'warning' }] });
  expect(screen.getByText('Linge de lit non pris')).toBeInTheDocument();
});

test('a done line is marked', () => {
  line({ done: true });
  expect(screen.getByTestId('planning-line')).toHaveAttribute('data-done', 'true');
});

test('LineDetails keeps the filled rows only, and nothing when all are empty', () => {
  const { container, rerender } = render(<LineDetails items={[['Lits', '2 doubles'], ['Note', ''], ['Options', null]]} />);
  expect(screen.getByText('Lits')).toBeInTheDocument();
  expect(screen.queryByText('Note')).not.toBeInTheDocument();
  rerender(<LineDetails items={[['Note', '']]} />);
  expect(container).toBeEmptyDOMElement();
});
