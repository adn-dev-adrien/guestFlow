// specs/resources/resource-booking-client-picker.md rule added 2026-12-09 (audit plugins-misc-5) — two clients with the same
// name are two rows: the options are keyed by id, never by their label.
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { vi } from 'vitest';
import ClientPickerField from '../ClientPickerField';

const OPTIONS = [
  { id: 1, firstName: 'Jean', lastName: 'Martin', groupLabel: 'Clients', detail: 'a@x.fr', searchText: 'jean martin a@x.fr' },
  { id: 2, firstName: 'Jean', lastName: 'Martin', groupLabel: 'Clients', detail: 'b@x.fr', searchText: 'jean martin b@x.fr' },
];

test('two homonyms are both listed, without a duplicate-key error, and the second one can be picked', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const onChange = vi.fn();
  render(<ThemeProvider theme={createTheme()}><ClientPickerField options={OPTIONS} value={null} onChange={onChange} /></ThemeProvider>);
  await userEvent.click(screen.getByLabelText('Client *'));
  const rows = await screen.findAllByText('Jean Martin');
  expect(rows).toHaveLength(2);
  await userEvent.click(screen.getByText('b@x.fr'));
  expect(onChange).toHaveBeenCalledWith(OPTIONS[1]);
  const duplicate = errors.mock.calls.filter((call) => /same key/.test(String(call[0])));
  errors.mockRestore();
  expect(duplicate).toEqual([]);
});
