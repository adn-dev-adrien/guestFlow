// specs/guest-app/guest-app-establishment-contacts-and-directions.md §4.2 — RepeatedRowsField: add, remove, move, an error under its row's field, the limit, the empty message,
// and the focus that goes on after a removal.
import React, { useState } from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { vi } from 'vitest';

import RepeatedRowsField from '../RepeatedRowsField';

const FIELDS = [{ key: 'name', label: 'Nom', cols: 3 }, { key: 'phone', label: 'Téléphone', cols: 3, inputMode: 'tel' }];

function Host({ initial = [], errors = {}, max = 20, onRows = () => {} }) {
  const [rows, setRows] = useState(initial);
  return (
    <RepeatedRowsField
      rows={rows}
      onChange={(next) => { setRows(next); onRows(next); }}
      fields={FIELDS}
      path="guestContacts"
      errors={errors}
      newRow={() => ({ name: '', phone: '' })}
      max={max}
      addLabel="Ajouter un contact"
      removeLabel="Retirer ce contact"
      rowLabel={(row, index) => `Contact ${index + 1}${row.name ? ` : ${row.name}` : ''}`}
      emptyMessage="Aucun contact."
    />
  );
}

const names = () => screen.getAllByLabelText('Nom').map((input) => input.value);

test('an empty list says so and offers to add', () => {
  render(<Host />);
  expect(screen.getByText('Aucun contact.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Ajouter un contact' })).toBeEnabled();
});

test('add appends an empty row; typing edits that row only and reports the whole list', () => {
  const onRows = vi.fn();
  render(<Host initial={[{ name: 'Sophie', phone: '06' }]} onRows={onRows} />);
  fireEvent.click(screen.getByRole('button', { name: 'Ajouter un contact' }));
  expect(names()).toEqual(['Sophie', '']);
  fireEvent.change(screen.getAllByLabelText('Nom')[1], { target: { value: 'Adrien' } });
  expect(onRows).toHaveBeenLastCalledWith([{ name: 'Sophie', phone: '06' }, { name: 'Adrien', phone: '' }]);
  expect(screen.queryByText('Aucun contact.')).not.toBeInTheDocument();
});

test('move up and down swap neighbours; the first cannot go up, the last cannot go down', () => {
  render(<Host initial={[{ name: 'A' }, { name: 'B' }, { name: 'C' }]} />);
  expect(screen.getByRole('button', { name: 'Monter · Contact 1 : A' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Descendre · Contact 3 : C' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Descendre · Contact 1 : A' }));
  expect(names()).toEqual(['B', 'A', 'C']);
  fireEvent.click(screen.getByRole('button', { name: 'Monter · Contact 3 : C' }));
  expect(names()).toEqual(['B', 'C', 'A']);
});

test('remove drops the row and puts the focus on the next row’s remove button, then on « add » when none is left', () => {
  render(<Host initial={[{ name: 'A' }, { name: 'B' }]} />);
  fireEvent.click(screen.getByRole('button', { name: 'Retirer ce contact · Contact 1 : A' }));
  expect(names()).toEqual(['B']);
  expect(screen.getByRole('button', { name: 'Retirer ce contact · Contact 1 : B' })).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: 'Retirer ce contact · Contact 1 : B' }));
  expect(screen.getByText('Aucun contact.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Ajouter un contact' })).toHaveFocus();
});

test('the server’s refusal is drawn under the field of the row it names, nowhere else; the list-level one above the rows', () => {
  render(<Host initial={[{ name: 'A' }, { name: '' }]} errors={{ 'guestContacts.1.name': 'Le nom est obligatoire.', guestContacts: '20 contacts au plus.' }} />);
  const second = screen.getByRole('group', { name: 'Contact 2' });
  expect(within(second).getByText('Le nom est obligatoire.')).toBeInTheDocument();
  expect(within(screen.getByRole('group', { name: 'Contact 1 : A' })).queryByText('Le nom est obligatoire.')).not.toBeInTheDocument();
  expect(within(second).getByLabelText('Nom')).toBeInvalid();
  expect(screen.getByRole('alert')).toHaveTextContent('20 contacts au plus.');
});

test('« add » is disabled at the limit', () => {
  render(<Host initial={[{ name: 'A' }, { name: 'B' }]} max={2} />);
  expect(screen.getByRole('button', { name: 'Ajouter un contact' })).toBeDisabled();
});

test('a row’s fields take their input mode from the descriptor', () => {
  render(<Host initial={[{ name: 'A' }]} />);
  expect(screen.getByLabelText('Téléphone')).toHaveAttribute('inputmode', 'tel');
});
