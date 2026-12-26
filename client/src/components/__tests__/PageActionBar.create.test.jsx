// ui-uniformity-2 (loop dec3) — one way to create: a labelled button from sm, a « + » icon button on a phone.
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import PageActionBar from '../PageActionBar';

function emulate(phone) {
  window.matchMedia = vi.fn((query) => ({
    matches: phone && /max-width:\s*599/.test(query),
    media: query,
    onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false; },
  }));
}
const original = window.matchMedia;
afterEach(() => { window.matchMedia = original; });

const bar = (create) => render(
  <MemoryRouter><ThemeProvider theme={theme}><PageActionBar title="Clients" create={create} /></ThemeProvider></MemoryRouter>,
);

test('from sm the create action is a labelled button', () => {
  emulate(false);
  const onClick = vi.fn();
  bar({ label: 'Nouveau client', onClick });
  const button = screen.getByRole('button', { name: 'Nouveau client' });
  expect(button).toHaveTextContent('Nouveau client');
  button.click();
  expect(onClick).toHaveBeenCalledTimes(1);
});

test('on a phone it is a « + » icon button that keeps the label as its name', () => {
  emulate(true);
  bar({ label: 'Nouveau client', onClick: () => {} });
  const button = screen.getByRole('button', { name: 'Nouveau client' });
  expect(button).not.toHaveTextContent('Nouveau client');
  expect(button.querySelector('[data-testid="AddIcon"]')).not.toBeNull();
});

test('a list draws the first contained and the others outlined', () => {
  emulate(false);
  bar([{ label: 'Créer un e-mail', onClick: () => {} }, { label: 'Nouveau modèle', onClick: () => {} }]);
  expect(screen.getByRole('button', { name: 'Créer un e-mail' }).className).toMatch(/contained/);
  expect(screen.getByRole('button', { name: 'Nouveau modèle' }).className).toMatch(/outlined/);
});

test('a phone bar holding only its tabs draws no empty first row (the 16 px strip on /comptabilite)', () => {
  emulate(true);
  render(
    <MemoryRouter><ThemeProvider theme={theme}><PageActionBar title="Comptabilité" tabs={<div data-testid="tabs">tabs</div>} /></ThemeProvider></MemoryRouter>,
  );
  expect(screen.getByTestId('tabs')).toBeInTheDocument();
  expect(screen.queryByTestId('page-action-bar-row')).toBeNull();
});
