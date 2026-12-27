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

test('grid placement and margins land on the outer span, the look stays on the button', () => {
  render(<IconAction label="Retirer" sx={{ width: 44, gridColumn: 3, ml: 1, '@container (min-width: 560px)': { gridColumn: 4, color: 'red' } }}><span>i</span></IconAction>);
  const button = screen.getByRole('button', { name: 'Retirer' });
  const outer = button.parentElement;
  expect(getComputedStyle(outer).gridColumnStart).toBe('3');
  expect(getComputedStyle(button).gridColumnStart).not.toBe('3');
  expect(getComputedStyle(outer).marginLeft).not.toBe('');
  expect(getComputedStyle(button).width).toBe('44px');
});
