// specs/resources/outside-booking-fiche-page.md rules 22-23 — the shared client card.
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { vi } from 'vitest';
import ClientSectionCard from '../ClientSectionCard';

const CLIENTS = [{ id: 1, firstName: 'Anne', lastName: 'Martin', email: 'a@x.fr' }, { id: 2, firstName: 'Paul', lastName: 'Durand', email: 'p@x.fr' }];

function setup(props = {}) {
  const handlers = { onSearchOpenChange: vi.fn(), onSearchInput: vi.fn(), onPick: vi.fn(), onEdit: vi.fn(), onCreate: vi.fn() };
  render(
    <ThemeProvider theme={createTheme()}>
      <ClientSectionCard client={CLIENTS[0]} clients={CLIENTS} clientId={1} searchOpen={false} {...handlers} {...props} />
    </ThemeProvider>,
  );
  return handlers;
}

test('an attached client is a chip that opens the client dialog, with the badges and footer slots', async () => {
  const { onEdit } = setup({ badges: <span>FR</span>, footer: <span>CGV acceptées</span> });
  await userEvent.click(screen.getByRole('button', { name: /Anne Martin/ }));
  expect(onEdit).toHaveBeenCalled();
  expect(screen.getByText('FR')).toBeInTheDocument();
  expect(screen.getByText('CGV acceptées')).toBeInTheDocument();
});

test('« Changer le client » asks to open the search; « Nouveau client » creates', async () => {
  const { onSearchOpenChange, onCreate } = setup();
  await userEvent.click(screen.getByRole('button', { name: 'Changer le client' }));
  expect(onSearchOpenChange).toHaveBeenCalledWith(true);
  await userEvent.click(screen.getByRole('button', { name: 'Nouveau client' }));
  expect(onCreate).toHaveBeenCalled();
});

test('with no client the search is shown; choosing a client reports it and closes the search', async () => {
  const { onPick, onSearchOpenChange } = setup({ client: null, clientId: '', searchOpen: true });
  await userEvent.click(screen.getByLabelText('Rechercher un client'));
  await userEvent.click(await screen.findByText(/Durand Paul/));
  expect(onPick).toHaveBeenCalledWith(CLIENTS[1]);
  expect(onSearchOpenChange).toHaveBeenCalledWith(false);
});

test('`renderSearch` replaces the search Autocomplete (the session fiche\'s picker ordered by stay)', () => {
  setup({ client: null, clientId: '', searchOpen: true, renderSearch: () => <div>picker maison</div> });
  expect(screen.getByText('picker maison')).toBeInTheDocument();
  expect(screen.queryByLabelText('Rechercher un client')).toBeNull();
});
