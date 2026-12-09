// specs/resources/outside-booking-fiche-page.md rule added 2026-12-09 (audit plugins-misc-5) — the fiche's client search keys
// its options by id (homonyms with no e-mail collide otherwise) and prints no bare « — » for a client without e-mail.
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { vi } from 'vitest';
import ClientSectionCard from '../ClientSectionCard';

const CLIENTS = [
  { id: 1, firstName: 'Jean', lastName: 'Martin', email: '' },
  { id: 2, firstName: 'Jean', lastName: 'Martin', email: '' },
  { id: 3, firstName: 'Anne', lastName: 'Durand', email: 'a@x.fr' },
];

test('homonyms with no e-mail are two rows without a duplicate key, and no row ends with a bare dash', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const onPick = vi.fn();
  render(
    <ThemeProvider theme={createTheme()}>
      <ClientSectionCard client={null} clients={CLIENTS} clientId="" searchOpen onSearchOpenChange={vi.fn()} onSearchInput={vi.fn()} onPick={onPick} onEdit={vi.fn()} onCreate={vi.fn()} />
    </ThemeProvider>,
  );
  await userEvent.click(screen.getByLabelText('Rechercher un client'));
  const rows = await screen.findAllByText('Martin Jean');
  expect(rows).toHaveLength(2);
  expect(screen.getByText('Durand Anne — a@x.fr')).toBeInTheDocument();
  expect(screen.queryByText(/—\s*$/)).toBeNull();
  await userEvent.click(rows[1]);
  expect(onPick).toHaveBeenCalledWith(CLIENTS[1]);
  const duplicate = errors.mock.calls.filter((call) => /same key/.test(String(call[0])));
  errors.mockRestore();
  expect(duplicate).toEqual([]);
});
