import React from 'react';
import { render, screen } from '@testing-library/react';

import LaundryDayCard from '../LaundryDayCard';

// Regression tests for the LaundryDayCard rendering rules
// (specs/linen/weekly-bed-linen-tracking.md rules 13, 13.bis, §6.1).
//
// These pin the rules that would otherwise silently regress if anyone touches the formatTowels /
// formatSheets helpers or the SideBlock fallback:
//   - All-zero on BOTH sides → renders nothing (rule 13).
//   - Drop-off only → renders ONLY the relevant sub-lines, never "À récupérer: 12 grandes".
//   - Zero-count towel sizes are omitted from the line (rule 13.bis).
//   - Mixed beds + towels render under the same block headers.

const ZERO = { singleBeds: 0, doubleBeds: 0, babyBeds: 0, largeTowels: 0, mediumTowels: 0, smallTowels: 0 };

// specs/linen/laundry-inline-quantities.md rule 1 — « À apporter » lists its items, one line per type (label, quantity);
// « À récupérer » stays a sentence. `line` reads the text of an « À apporter » row.
const line = (label) => screen.getByText(label).parentElement.textContent;

// specs/linen/linen-laundry-days.md rule 13 — the server decides which days carry a card; the card no longer
// hides itself when both sides are zero (the former weekly-bed-linen rule 13).
test('draws the card it is given even when both sides are entirely zero', () => {
  render(<LaundryDayCard data={{ dropOff: ZERO, pickUp: ZERO }} />);
  expect(screen.getByText('Linge à la blanchisserie')).toBeInTheDocument();
  expect(screen.getByText('À apporter')).toBeInTheDocument();
});

test('renders null when data is undefined / null', () => {
  const { container: a } = render(<LaundryDayCard data={undefined} />);
  expect(a.firstChild).toBeNull();
  const { container: b } = render(<LaundryDayCard data={null} />);
  expect(b.firstChild).toBeNull();
});

test('drop-off only: pickUp side shows the em-dash placeholder', () => {
  render(<LaundryDayCard data={{
    dropOff: { ...ZERO, doubleBeds: 2, largeTowels: 3, smallTowels: 3 },
    pickUp: ZERO,
  }} />);
  expect(screen.getByText('À apporter')).toBeInTheDocument();
  expect(screen.getByText('À récupérer')).toBeInTheDocument();
  // Drop-off side shows the lines, pickUp side shows the "—" placeholder.
  expect(line('Double')).toBe('Double2');
  expect(line('Grande')).toBe('Grande3');
  expect(screen.getByText('—')).toBeInTheDocument();
});

test('hides a towel size when its count is zero (rule 13.bis)', () => {
  // medium = 0 must NOT render "0 moyennes"; the medium segment is omitted entirely.
  render(<LaundryDayCard data={{
    dropOff: { ...ZERO, largeTowels: 7, mediumTowels: 0, smallTowels: 7 },
    pickUp: ZERO,
  }} />);
  // Only the non-zero sizes get a line.
  expect(line('Grande')).toBe('Grande7');
  expect(line('Petite')).toBe('Petite7');
  expect(screen.queryByText(/moyenne/i)).not.toBeInTheDocument();
});

test('renders the 3 towel sizes when ALL are non-zero (medium > 0 use case)', () => {
  render(<LaundryDayCard data={{
    dropOff: { ...ZERO, largeTowels: 4, mediumTowels: 2, smallTowels: 4 },
    pickUp: ZERO,
  }} />);
  expect([line('Grande'), line('Moyenne'), line('Petite')]).toEqual(['Grande4', 'Moyenne2', 'Petite4']);
});

test('beds AND towels render side-by-side with their own labels', () => {
  render(<LaundryDayCard data={{
    dropOff: { singleBeds: 9, doubleBeds: 8, babyBeds: 1, largeTowels: 19, mediumTowels: 0, smallTowels: 19 },
    pickUp: ZERO,
  }} />);
  // Adrien's prod numbers pinned through the formatter — any wording change breaks here.
  expect(screen.getByText('Draps')).toBeInTheDocument();
  expect(screen.getByText('Serviettes et peignoirs')).toBeInTheDocument();
  expect([line('Double'), line('Simple'), line('Bébé')]).toEqual(['Double8', 'Simple9', 'Bébé1']);
  expect([line('Grande'), line('Petite')]).toEqual(['Grande19', 'Petite19']);
});

test('one line per type, whatever the count', () => {
  render(<LaundryDayCard data={{
    dropOff: { singleBeds: 1, doubleBeds: 1, babyBeds: 0, largeTowels: 1, mediumTowels: 0, smallTowels: 1 },
    pickUp: ZERO,
  }} />);
  // One line per type, so the label is the type's name, never pluralised by the count.
  expect([line('Double'), line('Simple'), line('Grande'), line('Petite')]).toEqual(['Double1', 'Simple1', 'Grande1', 'Petite1']);
});

test('pickup-only week renders the symmetric layout (drop-off side is "—")', () => {
  // A previous-week drop-off bouncing back: only the pickUp side has data.
  render(<LaundryDayCard data={{
    dropOff: ZERO,
    pickUp: { ...ZERO, doubleBeds: 5, largeTowels: 10, smallTowels: 10 },
  }} />);
  expect(screen.getByText('À apporter')).toBeInTheDocument();
  expect(screen.getByText('À récupérer')).toBeInTheDocument();
  expect(screen.getByText(/5 doubles/)).toBeInTheDocument();
  expect(screen.getByText(/10 grandes · 10 petites/)).toBeInTheDocument();
  expect(screen.getByText('—')).toBeInTheDocument(); // drop-off placeholder
});

test('all-zero on ONE side + non-zero on the other still renders the card (not symmetric to rule 13)', () => {
  // Rule 13 fires ONLY when both sides are zero. Exactly one zero side is the regular case.
  const { container } = render(<LaundryDayCard data={{
    dropOff: { ...ZERO, doubleBeds: 1 },
    pickUp: ZERO,
  }} />);
  // The card itself renders (root MUI Card element is present).
  expect(container.firstChild).not.toBeNull();
});
