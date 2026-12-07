import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';

import GuestsBedsSection from '../reservation/GuestsBedsSection';
import { ReservationFormProvider } from '../reservation/ReservationFormContext';

// specs/options/baby-bed-count-independent.md rules 1-3 — the « Lits bébé » counter shows as soon as the party has a baby OR a child,
// and its bound is the cots free for the stay (`maxBabyBedsByRule`, the server's answer), not the number of babies and children.

function ctx(overrides = {}) {
  return {
    formSectionCardSx: {}, lockedSectionSx: {}, formSectionContentSx: {},
    form: { adults: 2, children: 0, teens: 0, babies: 0, babyBeds: '' },
    updateForm: () => {},
    maxGuestsAllowed: 6, maxBabiesAllowed: 2,
    exceedsGuestsCapacity: false, exceedsBabiesCapacity: false,
    guestsCount: 2,
    maxBabyBedsByRule: 3, remainingBabyBeds: 3,
    propertyOptions: [],
    ...overrides,
  };
}

const renderSection = (value) => render(
  <ReservationFormProvider value={value}><GuestsBedsSection /></ReservationFormProvider>,
);

test('a child and no baby → the counter is shown', () => {
  renderSection(ctx({ form: { adults: 2, children: 1, teens: 0, babies: 0, babyBeds: 0 } }));
  expect(screen.getByLabelText(/Lits bébé/i)).toBeInTheDocument();
});

test('no baby and no child → no counter', () => {
  renderSection(ctx());
  expect(screen.queryByLabelText(/Lits bébé/i)).not.toBeInTheDocument();
});

test('one baby, three cots free → the count goes up to three', () => {
  const updateForm = vi.fn();
  renderSection(ctx({ form: { adults: 2, children: 0, teens: 0, babies: 1, babyBeds: 0 }, updateForm }));
  const input = screen.getByLabelText(/Lits bébé/i);
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: '3' } });
  fireEvent.blur(input);
  expect(updateForm).toHaveBeenCalledWith({ babyBeds: 3 });
});

test('four typed with three free → clamped to the free cots', () => {
  const updateForm = vi.fn();
  renderSection(ctx({ form: { adults: 2, children: 0, teens: 0, babies: 1, babyBeds: 0 }, updateForm }));
  const input = screen.getByLabelText(/Lits bébé/i);
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: '4' } });
  fireEvent.blur(input);
  expect(updateForm).toHaveBeenCalledWith({ babyBeds: 3 });
});

test('rule 1 — a property that accepts no baby or reaches no cot → no counter, even with a child', () => {
  renderSection(ctx({ form: { adults: 2, children: 1, teens: 0, babies: 0, babyBeds: 0 }, babyBedsOffered: false }));
  expect(screen.queryByLabelText(/Lits bébé/i)).not.toBeInTheDocument();
});
