// specs/planning/dashboard-day-strip-and-key-figures.md rules 1-5 — the home's stay tile folds its detail behind a summary row.
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { vi } from 'vitest';
import theme from '../../theme';

vi.mock('../CollectionStatusCell', () => ({ __esModule: true, default: () => <div>COLLECTION_STATUS</div> }));
vi.mock('../../plugins/sdk/Slot', () => ({ default: () => null, Contribution: ({ children }) => children }));
import StayEventBody from '../StayEventBody';

const NOTE = 'Message plateforme\nsur deux lignes';
const STAY = {
  id: 7, firstName: 'Camille', lastName: 'Martin', propertyName: 'Gîte', adults: 2,
  doubleBeds: 1, singleBeds: 0, babyBeds: 0, options: [{ title: 'Petit-déjeuner', quantity: 2 }], notes: NOTE,
  cautionAmount: 300, cautionReceived: false, operationalCollection: { due: 10 },
};
const renderBody = (props = {}) => render(
  <ThemeProvider theme={theme}>
    <StayEventBody kind="arrival" reservation={STAY} time="15:00" onToggle={vi.fn()} onCheckInDone={vi.fn()} onOpen={vi.fn()} {...props} />
  </ThemeProvider>,
);

test('the detail is folded by default behind « Lits, options, note »', () => {
  renderBody();
  const fold = screen.getByRole('button', { name: 'Lits, options, note' });
  expect(fold).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByText(/Message plateforme/)).not.toBeInTheDocument();
});

test('the chevron row opens and closes the detail, the note keeps its line breaks', () => {
  renderBody();
  const fold = screen.getByRole('button', { name: 'Lits, options, note' });
  fireEvent.click(fold);
  expect(fold).toHaveAttribute('aria-expanded', 'true');
  expect(fold).toHaveAttribute('aria-controls');
  expect(screen.getByText(/Message plateforme/).textContent).toBe(NOTE);
  fireEvent.click(fold);
  expect(fold).toHaveAttribute('aria-expanded', 'false');
});

test('the click on the line still opens the fiche, without touching the fold', () => {
  const onOpen = vi.fn();
  renderBody({ onOpen });
  fireEvent.click(screen.getByRole('button', { name: /Camille Martin/ }));
  expect(onOpen).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'Lits, options, note' })).toHaveAttribute('aria-expanded', 'false');
});

test('the caution badge and the collection status stay visible when folded', () => {
  renderBody();
  expect(screen.getByText(/Caution/)).toBeInTheDocument();
  expect(screen.getByText('COLLECTION_STATUS')).toBeInTheDocument();
});

test('the summary names only what the stay has, and a stay with nothing has no row', () => {
  const { unmount } = renderBody({ reservation: { ...STAY, doubleBeds: 0, notes: '', options: [{ title: 'Petit-déjeuner', quantity: 1 }] } });
  expect(screen.getByRole('button', { name: 'Options' })).toBeInTheDocument();
  unmount();
  renderBody({ reservation: { ...STAY, doubleBeds: 0, notes: '', options: [] } });
  expect(screen.queryByRole('button', { name: /Options|Lits|Note/ })).not.toBeInTheDocument();
});

test('reception keeps its line-wide fold', () => {
  renderBody({ onOpen: undefined, receptionMode: true });
  const line = screen.getByRole('button', { name: /Camille Martin/ });
  expect(line).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(line);
  expect(screen.getByText(/Message plateforme/)).toBeInTheDocument();
});
