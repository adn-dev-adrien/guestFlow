import React from 'react';
import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';

import ReservationCard from '../ReservationCard';
import DepartureMiniRow from '../DepartureMiniRow';
import theme from '../../theme';

// The plugins' slots need the auth context: this card renders none of them here.
vi.mock('../../plugins/sdk/Slot', () => ({ default: () => null, Contribution: ({ children }) => children }));

// specs/design-system/design-system.md §3.1 — « never filled semantic Chips for statuses »; specs/planning/planning-two-views.md rule 9 —
// the alerts of a line are soft badges (soft background + dark text tokens), never a raw colour.

const hex = (h) => {
  const n = parseInt(h.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
};
const chipOf = (text) => screen.getByText(text).closest('.MuiChip-root');
const withTheme = (ui) => render(<ThemeProvider theme={theme}>{ui}</ThemeProvider>);

const ARRIVAL = {
  id: 1, clientId: 2, firstName: 'Léa', lastName: 'Martin', propertyName: 'Gîte',
  checkInTime: '16:00', checkInReady: false, adults: 2,
  bedLinenAlert: { type: 'no_linen' }, cautionAmount: 300, cautionReceived: false,
};

test('the arrival alerts use the soft warning tokens, not a filled chip', () => {
  withTheme(<ReservationCard reservation={ARRIVAL} onToggleReady={() => {}} />);
  for (const text of ['Linge de lit non pris', 'Caution à percevoir : 300,00 €']) {
    const style = window.getComputedStyle(chipOf(text));
    expect(style.backgroundColor).toBe(hex(theme.palette.warning.soft));
    expect(style.color).toBe(hex(theme.palette.warning.text));
  }
});

test('the cleaning alert of a departure uses the soft error tokens', () => {
  withTheme(<DepartureMiniRow reservation={{ id: 3, propertyName: 'Gîte', firstName: 'A', lastName: 'B' }} onToggleDone={() => {}} alertInfo={{ type: 'red', cleaningDisplay: '1 h' }} />);
  const style = window.getComputedStyle(chipOf('Ménage : 1 h'));
  expect(style.backgroundColor).toBe(hex(theme.palette.error.soft));
  expect(style.color).toBe(hex(theme.palette.error.text));
});
