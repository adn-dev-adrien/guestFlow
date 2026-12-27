// specs/payments/cancellation-compensation.md rule 32 — « Ajouter une indemnité » picks the platform and the lodging from the configured lists; a name no longer configured can still be typed.
import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../theme';
import { setPlatformDisplayNames } from '../../constants/platforms';

vi.mock('../../services/calendarApi', () => ({ __esModule: true, calendarApi: { getPlatforms: vi.fn() } }));
vi.mock('../../services/catalogueApi', () => ({ __esModule: true, catalogueApi: { getProperties: vi.fn() } }));

import { calendarApi } from '../../services/calendarApi';
import { catalogueApi } from '../../services/catalogueApi';
import CancellationCompensationDialog from '../CancellationCompensationDialog';

beforeEach(() => {
  calendarApi.getPlatforms.mockResolvedValue({ platforms: ['direct', 'Airbnb', 'Booking'] });
  catalogueApi.getProperties.mockResolvedValue([{ id: 1, name: 'Le Lodge' }, { id: 2, name: 'Granja' }]);
});

function open() {
  const onSubmit = vi.fn();
  render(
    <ThemeProvider theme={theme}>
      <CancellationCompensationDialog open mode="create" onClose={vi.fn()} onSubmit={onSubmit} />
    </ThemeProvider>,
  );
  return onSubmit;
}

test('the platform and the lodging are pick lists of the configured names', async () => {
  const user = userEvent.setup();
  open();
  await user.click(screen.getByRole('combobox', { name: /Plateforme/ }));
  expect(await screen.findByRole('option', { name: 'Booking' })).toBeInTheDocument();
  await user.click(screen.getByRole('option', { name: 'Booking' }));
  expect(screen.getByRole('combobox', { name: /Plateforme/ })).toHaveValue('Booking');
  await user.click(screen.getByRole('combobox', { name: 'Logement' }));
  await waitFor(() => expect(screen.getByRole('option', { name: 'Granja' })).toBeInTheDocument());
  await user.click(screen.getByRole('option', { name: 'Granja' }));
  expect(screen.getByRole('combobox', { name: 'Logement' })).toHaveValue('Granja');
});

test('free typing still works for a platform that is not configured', async () => {
  const user = userEvent.setup();
  open();
  await user.type(screen.getByRole('combobox', { name: /Plateforme/ }), 'Ancienne plateforme');
  expect(screen.getByRole('combobox', { name: /Plateforme/ })).toHaveValue('Ancienne plateforme');
  expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Ajouter' })).toBeEnabled();
});

test('a picked platform shows its display label and stores its canonical value', async () => {
  setPlatformDisplayNames({ gitesdefrance: 'Gîtes de France' });
  calendarApi.getPlatforms.mockResolvedValue({ platforms: ['direct', 'GitesDeFrance'] });
  const user = userEvent.setup();
  const onSubmit = open();
  await user.click(screen.getByRole('combobox', { name: /Plateforme/ }));
  expect(screen.queryByRole('option', { name: /direct/i })).not.toBeInTheDocument();
  await user.click(await screen.findByRole('option', { name: 'Gîtes de France' }));
  expect(screen.getByRole('combobox', { name: /Plateforme/ })).toHaveValue('Gîtes de France');
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Ajouter' }));
  expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ platform: 'GitesDeFrance' }));
});
