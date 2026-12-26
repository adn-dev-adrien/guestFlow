// specs/reservations/reservation-fiche-declutter.md rule 27 — on a stored reservation the « Client » card reads like « Séjour » and « Voyageurs »: its two buttons sit behind « Modifier ».
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { vi } from 'vitest';
import ClientSectionCard from '../../fiche/ClientSectionCard';
import FoldableClientCard from '../FoldableClientCard';

const CLIENTS = [{ id: 1, firstName: 'Anne', lastName: 'Martin', email: 'a@x.fr' }];
const setup = ({ Card = ClientSectionCard, ...props } = {}) => render(
  <ThemeProvider theme={createTheme()}>
    <Card client={CLIENTS[0]} clients={CLIENTS} clientId={1} searchOpen={false} onSearchOpenChange={vi.fn()} onSearchInput={vi.fn()} onPick={vi.fn()} onEdit={vi.fn()} onCreate={vi.fn()} {...props} />
  </ThemeProvider>,
);

test('FoldableClientCard: closed at opening, the card shows the client and « Modifier » only', () => {
  setup({ Card: FoldableClientCard, footer: <span>CGV acceptées</span> });
  expect(screen.queryByRole('button', { name: 'Changer le client' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Nouveau client' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Modifier' })).toHaveAttribute('aria-expanded', 'false');
  expect(screen.getByText('CGV acceptées')).toBeInTheDocument();
});

test('FoldableClientCard: « Modifier » reveals both buttons, « Replier » hides them again', async () => {
  setup({ Card: FoldableClientCard });
  await userEvent.click(screen.getByRole('button', { name: 'Modifier' }));
  expect(screen.getByRole('button', { name: 'Changer le client' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Nouveau client' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Replier' }));
  expect(screen.queryByRole('button', { name: 'Changer le client' })).not.toBeInTheDocument();
});

test('ClientSectionCard alone (reservation being created, devis, session fiche): the two buttons stay in view, no « Modifier »', () => {
  setup();
  expect(screen.getByRole('button', { name: 'Changer le client' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Modifier' })).not.toBeInTheDocument();
});
