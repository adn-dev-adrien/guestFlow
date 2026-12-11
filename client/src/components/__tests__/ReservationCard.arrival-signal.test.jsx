// specs/guest-app/guest-app-arrival-signal.md rule 16 — the planning card offers the « Arrivé 16 h 42 » slot only until its arrival SAS is validated.
import React from 'react';
import { vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import theme from '../../theme';

vi.mock('../../plugins/sdk/Slot', () => ({
  default: ({ name, reservationId }) => <span data-testid="slot">{`${name}:${reservationId}`}</span>,
  Contribution: ({ children }) => children,
}));

import ReservationCard from '../ReservationCard';

const card = (extra) => render(
  <ThemeProvider theme={theme}>
    <ReservationCard reservation={{ id: 12, firstName: 'Claire', lastName: 'Morel', options: [], resources: [], ...extra }} onToggleReady={() => {}} onOpenSas={() => {}} />
  </ThemeProvider>,
);

test('rule 16 — before the SAS the card offers the arrival chip slot', () => {
  card({});
  expect(screen.getByText('planning.arrivalChip:12')).toBeInTheDocument();
});

test('rule 16 — once the arrival SAS is validated the slot is gone', () => {
  card({ arrivalSasDoneAt: new Date().toISOString() });
  expect(screen.queryByText('planning.arrivalChip:12')).not.toBeInTheDocument();
});
