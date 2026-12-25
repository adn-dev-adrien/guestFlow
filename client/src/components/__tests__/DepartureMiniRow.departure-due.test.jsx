import React from 'react';
import { render, screen } from '@testing-library/react';

import DepartureMiniRow from '../DepartureMiniRow';

// specs/sas/arrival-sas-rework.md rule 46 — the departure line says what is left to collect, from the server's `departureDue`:
// a red « Complément à percevoir » and a grey « Note », each only above 0.

const BASE = {
  id: 200, firstName: 'M.', lastName: 'Martin', propertyName: 'Studio', platform: 'booking', checkOutTime: '10:00', checkOutDone: false,
};
const noop = () => {};
const draw = (departureDue) => render(<DepartureMiniRow reservation={{ ...BASE, departureDue }} onToggleDone={noop} />);

test('a complement to collect is a red badge on the closed line', () => {
  draw({ pending: 60.4, note: 0 });
  expect(screen.getByText(/Complément à percevoir : 60,40/)).toBeInTheDocument();
  expect(screen.queryByText(/Note :/)).not.toBeInTheDocument();
});

test('purchases are a neutral « Note » badge, never the complement', () => {
  draw({ pending: 0, note: 24 });
  expect(screen.getByText(/Note : 24,00/)).toBeInTheDocument();
  expect(screen.queryByText(/Complément/)).not.toBeInTheDocument();
});

test('both can stand together; nothing at 0 or without the field', () => {
  const { unmount } = draw({ pending: 10, note: 5 });
  expect(screen.getByText(/Complément à percevoir : 10,00/)).toBeInTheDocument();
  expect(screen.getByText(/Note : 5,00/)).toBeInTheDocument();
  unmount();
  draw({ pending: 0, note: 0 });
  expect(screen.queryByText(/Complément|Note :/)).not.toBeInTheDocument();
});
