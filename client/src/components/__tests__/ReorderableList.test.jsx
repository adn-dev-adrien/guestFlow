// specs/settings/property-display-order.md — the Monter / Descendre list.
import React, { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ReorderableList from '../ReorderableList';

function Harness({ initial = ['A', 'B', 'C'], onChange = () => {} }) {
  const [rows, setRows] = useState(initial.map((name) => ({ id: name, name })));
  return (
    <ReorderableList
      label="Ordre"
      rows={rows}
      onChange={(next) => { setRows(next); onChange(next); }}
      getKey={(r) => r.id}
      renderRow={(r) => <span>{r.name}</span>}
      upLabel={(r) => `Monter · ${r.name}`}
      downLabel={(r) => `Descendre · ${r.name}`}
    />
  );
}

const order = () => within(screen.getByRole('list', { name: 'Ordre' })).getAllByRole('listitem').map((li) => li.textContent);

test('Descendre then Monter move a row and report the new order', async () => {
  const onChange = vi.fn();
  render(<Harness onChange={onChange} />);
  await userEvent.click(screen.getByRole('button', { name: 'Descendre · A' }));
  expect(order()).toEqual(['B', 'A', 'C']);
  expect(onChange).toHaveBeenLastCalledWith([{ id: 'B', name: 'B' }, { id: 'A', name: 'A' }, { id: 'C', name: 'C' }]);
  await userEvent.click(screen.getByRole('button', { name: 'Monter · C' }));
  expect(order()).toEqual(['B', 'C', 'A']);
});

test('the first row cannot go up and the last cannot go down', () => {
  render(<Harness />);
  expect(screen.getByRole('button', { name: 'Monter · A' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Descendre · C' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Descendre · A' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Monter · C' })).toBeEnabled();
});

test('the focus stays on the button just pressed so it can be pressed again', async () => {
  render(<Harness initial={['A', 'B', 'C', 'D']} />);
  await userEvent.click(screen.getByRole('button', { name: 'Descendre · A' }));
  expect(screen.getByRole('button', { name: 'Descendre · A' })).toHaveFocus();
  await userEvent.keyboard('{Enter}');
  expect(order()).toEqual(['B', 'C', 'A', 'D']);
  expect(screen.getByRole('button', { name: 'Descendre · A' })).toHaveFocus();
});

test('a row that reaches an end hands the focus to its other button', async () => {
  render(<Harness initial={['A', 'B']} />);
  await userEvent.click(screen.getByRole('button', { name: 'Descendre · A' }));
  expect(order()).toEqual(['B', 'A']);
  expect(screen.getByRole('button', { name: 'Monter · A' })).toHaveFocus();
});

test('disabled turns every button off', () => {
  render(
    <ReorderableList
      label="Ordre" rows={[{ id: 1, name: 'A' }, { id: 2, name: 'B' }]} onChange={() => {}} getKey={(r) => r.id}
      renderRow={(r) => r.name} upLabel={(r) => `Monter · ${r.name}`} downLabel={(r) => `Descendre · ${r.name}`} disabled
    />,
  );
  screen.getAllByRole('button').forEach((b) => expect(b).toBeDisabled());
});
