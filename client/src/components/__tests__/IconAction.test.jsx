// ui-uniformity-9 (loop dec3) — an icon-only button names itself for the screen reader and the mouse.
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import IconAction from '../IconAction';

test('label becomes the accessible name and the tooltip', async () => {
  render(<IconAction label="Copier le lien"><span>i</span></IconAction>);
  const button = screen.getByRole('button', { name: 'Copier le lien' });
  fireEvent.mouseOver(button);
  expect(await screen.findByRole('tooltip', {}, { timeout: 2000 })).toHaveTextContent('Copier le lien');
});

test('a disabled button keeps its name and stays disabled', () => {
  render(<IconAction label="Retirer" disabled><span>i</span></IconAction>);
  expect(screen.getByRole('button', { name: 'Retirer' })).toBeDisabled();
});

test('the accessible name is carried once, by the button', () => {
  render(<IconAction label="Copier"><span>i</span></IconAction>);
  expect(screen.getAllByLabelText('Copier')).toHaveLength(1);
});
