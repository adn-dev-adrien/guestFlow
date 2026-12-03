// specs/linen/laundry-inline-quantities.md §3 rules 1-3, 6 — the lines of « À apporter », in reading and in editing.
import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { vi } from 'vitest';

import DropOffLines from '../DropOffLines';

const ZERO = { singleBeds: 0, doubleBeds: 0, babyBeds: 0, largeTowels: 0, mediumTowels: 0, smallTowels: 0, bathMats: 0 };
const SIX = ['singleBeds', 'doubleBeds', 'babyBeds', 'largeTowels', 'mediumTowels', 'smallTowels'];
const ALL = [...SIX, 'bathMats'];
const draw = (props) => render(<DropOffLines counts={ZERO} computed={ZERO} manual={null} types={ALL} editing={false} onChange={() => {}} {...props} />);

test('reading lists the types that are not at 0, one line each, under their family', () => {
  draw({ counts: { ...ZERO, doubleBeds: 3, largeTowels: 8 } });
  expect(screen.getByText('Draps')).toBeInTheDocument();
  expect(screen.getByText('Serviettes et peignoirs')).toBeInTheDocument();
  expect(screen.getByText('Double').parentElement).toHaveTextContent('Double3');
  expect(screen.getByText('Grande').parentElement).toHaveTextContent('Grande8');
  expect(screen.queryByText('Simple')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});

test('reading with everything at 0 says « — »', () => {
  draw({});
  expect(screen.getByText('—')).toBeInTheDocument();
});

test('editing lists every type of the card, so a missing one can be added; the untracked mats are left out', () => {
  draw({ editing: true, types: SIX });
  for (const label of ['Double', 'Simple', 'Bébé', 'Grande', 'Moyenne', 'Petite']) expect(screen.getByRole('group', { name: label })).toBeInTheDocument();
  expect(screen.queryByRole('group', { name: 'Tapis' })).toBeNull();
  draw({ editing: true });
  expect(screen.getByRole('group', { name: 'Tapis' })).toBeInTheDocument();
});

test('reading leaves out the mats the card does not list, even with a count', () => {
  draw({ counts: { ...ZERO, bathMats: 2, doubleBeds: 1 }, types: SIX });
  expect(screen.queryByText('Tapis')).toBeNull();
});

test('« + » and « − » report the new total; the field takes a typed figure on blur', () => {
  const onChange = vi.fn();
  draw({ editing: true, counts: { ...ZERO, doubleBeds: 3 }, onChange });
  const row = screen.getByRole('group', { name: 'Double' });
  fireEvent.click(within(row).getByRole('button', { name: 'Augmenter double' }));
  expect(onChange).toHaveBeenLastCalledWith('doubleBeds', 4);
  fireEvent.click(within(row).getByRole('button', { name: 'Diminuer double' }));
  expect(onChange).toHaveBeenLastCalledWith('doubleBeds', 2);
  const input = within(row).getByRole('textbox', { name: 'Double' });
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: '12' } });
  fireEvent.blur(input);
  expect(onChange).toHaveBeenLastCalledWith('doubleBeds', 12);
});

test('« − » stops at 0 and a typed figure is held to 0..999', () => {
  const onChange = vi.fn();
  draw({ editing: true, counts: { ...ZERO, doubleBeds: 0 }, onChange });
  const row = screen.getByRole('group', { name: 'Double' });
  expect(within(row).getByRole('button', { name: 'Diminuer double' })).toBeDisabled();
  const input = within(row).getByRole('textbox', { name: 'Double' });
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: '5000' } });
  fireEvent.blur(input);
  expect(onChange).toHaveBeenLastCalledWith('doubleBeds', 999);
});

test('rule 6: a line with its own manual line says the computed quantity and goes back to it with null', () => {
  const onChange = vi.fn();
  draw({ editing: true, counts: { ...ZERO, doubleBeds: 5 }, computed: { ...ZERO, doubleBeds: 3 }, manual: { ...ZERO, doubleBeds: 2 }, onChange });
  const row = screen.getByRole('group', { name: 'Double' });
  expect(row).toHaveTextContent('prévu : 3');
  fireEvent.click(within(row).getByRole('button', { name: 'Double : revenir au calcul' }));
  expect(onChange).toHaveBeenCalledWith('doubleBeds', null);
  expect(within(screen.getByRole('group', { name: 'Simple' })).queryByText(/prévu/)).toBeNull();
});
