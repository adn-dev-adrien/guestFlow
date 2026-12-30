// specs/guest-app/guest-app-estate-map.md rule 8 — the sheet follows the finger, and the click that ends a drag on the handle does not undo it.
import { createEvent, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import EstateSheet from '../components/EstateSheet';

const pointer = (type, node, clientY) => {
  const event = createEvent[type](node);
  Object.defineProperties(event, { clientY: { value: clientY }, pointerId: { value: 1 } });
  fireEvent(node, event);
};
const drag = (node, from, to) => {
  pointer('pointerDown', node, from);
  pointer('pointerMove', node, (from + to) / 2);
  pointer('pointerMove', node, to);
  pointer('pointerUp', node, to);
  fireEvent.click(node, { detail: 1 });
};

it('dragged up it stays open in full; a plain touch of the handle lowers it; dragged down it closes', () => {
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
  const onClose = vi.fn();
  render(<EstateSheet shown title="Les brebis" onClose={onClose}>texte</EstateSheet>);
  const sheet = screen.getByRole('dialog');
  drag(screen.getByRole('button', { name: 'Agrandir la fiche' }), 500, 100);
  expect(sheet).toHaveClass('full');
  const handle = screen.getByRole('button', { name: 'Réduire la fiche' });
  pointer('pointerDown', handle, 100);
  pointer('pointerUp', handle, 100);
  fireEvent.click(handle, { detail: 1 });
  expect(sheet).not.toHaveClass('full');
  drag(screen.getByRole('button', { name: 'Agrandir la fiche' }), 400, 790);
  expect(onClose).toHaveBeenCalled();
});
