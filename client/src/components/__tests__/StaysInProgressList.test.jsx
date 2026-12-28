// specs/planning/dashboard-day-strip-and-key-figures.md rule 14 — the home's « Séjours en cours ».
import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';
import StaysInProgressList from '../StaysInProgressList';

const wrap = (ui) => render(<ThemeProvider theme={theme}>{ui}</ThemeProvider>);
const STAY = { key: 'stay-7', untilLabel: "jusqu'au mer. 30 déc.", reservation: { id: 7, firstName: 'Jean', lastName: 'Dupont', propertyName: 'Gîte', adults: 2 } };

test('no stay in progress, nothing drawn', () => {
  const { container } = wrap(<StaysInProgressList stays={[]} onOpen={() => {}} />);
  expect(container).toBeEmptyDOMElement();
});

test('one tile per stay, with its departure day; a click opens the fiche', async () => {
  const onOpen = vi.fn();
  wrap(<StaysInProgressList stays={[STAY]} onOpen={onOpen} />);
  expect(screen.getByText('Séjours en cours')).toBeInTheDocument();
  expect(screen.getByText(/jusqu'au mer\. 30 déc\./)).toBeInTheDocument();
  await userEvent.click(screen.getByText('Jean Dupont'));
  expect(onOpen).toHaveBeenCalledWith(STAY.reservation);
});
