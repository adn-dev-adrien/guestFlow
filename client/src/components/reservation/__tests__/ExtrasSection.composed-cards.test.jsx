// specs/reservations/composed-stay-shared-options.md rules 3, 9, 10 + the mandatory lines of a composed fiche — one card per included property, then « Options du séjour »:
// the articles bought for the whole stay appear once, in the last card, and in no property card; the cleaning and the bed linen of a property are locked ON, « Obligatoire ».
import React from 'react';
import { render, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { ReservationFormProvider } from '../ReservationFormContext';
import ExtrasSection from '../ExtrasSection';
import { makeMockContext } from './mockReservationForm';

vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));

const CLEANING = { id: 10, title: 'Ménage', price: 90, priceType: 'per_stay', autoOptionType: 'cleaning' };
const LINEN = { id: 11, title: 'Linge de lit', price: 15, priceType: 'per_person', countsAsBedLinen: 1 };
const BEER = {
  id: 12, title: 'Bière artisanale', price: 4, priceType: 'per_stay', stayWide: 1, category: 'Boissons',
};
const BEER_STAY = { ...BEER, price: 5 };

const GRANJA = {
  propertyId: 1, name: 'La Granja', persons: 6, defaults: [], beds: null, catalogue: { options: [CLEANING, LINEN, BEER], optionGroups: null },
};
const LODGE = {
  propertyId: 2, name: 'Aventura Lodge', persons: 4, defaults: [], beds: null, catalogue: { options: [BEER], optionGroups: null },
};
const STAY = {
  options: [BEER_STAY],
  optionGroups: { ungrouped: [], groups: [{ category: 'Boissons', options: [BEER_STAY], pinned: [], foldable: [BEER_STAY], enabledCount: 0 }] },
  defaultOptionIds: [],
  includedOptionIds: [],
  persons: 10,
};

function renderExtras(overrides) {
  const ctx = makeMockContext({
    stayComposed: true,
    composedLeadId: 1,
    optionPropertyGroups: [GRANJA, LODGE],
    composedStayCatalogue: STAY,
    mandatoryOptionLines: [],
    propertyMandatoryLines: [],
    setOptionInComplement: vi.fn(),
    setPropertyBeds: vi.fn(),
    ...overrides,
  });
  render(<ReservationFormProvider value={ctx}><ExtrasSection /></ReservationFormProvider>);
  // hourly-gift-9 — a card being created is one line, except the lead's: these tests read the rows, so they open the others.
  screen.queryAllByRole('button', { name: 'Modifier' }).forEach((button) => fireEvent.click(button));
  return ctx;
}
const cardOf = (name) => screen.getAllByTestId('option-property-card').find((card) => within(card).queryByRole('heading', { name }));

test('rule 9 — one card per property, then « Options du séjour », each with its muted line', () => {
  renderExtras();
  const cards = screen.getAllByTestId('option-property-card');
  expect(cards).toHaveLength(2);
  expect(within(cardOf('La Granja')).getByText('6 personnes · logement principal')).toBeInTheDocument();
  expect(within(cardOf('Aventura Lodge')).getByText('4 personnes')).toBeInTheDocument();
  const stay = screen.getByTestId('option-stay-card');
  expect(within(stay).getByRole('heading', { name: 'Options du séjour' })).toBeInTheDocument();
  expect(within(stay).getByText('10 personnes · 2 logements')).toBeInTheDocument();
  expect(cards[1].compareDocumentPosition(stay) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test('rule 3 — a stay-wide article is in no property card and once in « Options du séjour », at the stay\'s price, naming the whole stay', async () => {
  const user = userEvent.setup();
  const ctx = renderExtras();
  expect(within(cardOf('La Granja')).queryByText('Bière artisanale')).toBeNull();
  expect(within(cardOf('Aventura Lodge')).queryByText('Bière artisanale')).toBeNull();
  const stay = screen.getByTestId('option-stay-card');
  await user.click(within(stay).getByText(/Boissons/));
  expect(within(stay).getAllByText('Bière artisanale')).toHaveLength(1);
  expect(within(stay).getAllByText(/5,00/).length).toBeGreaterThan(0);
  expect(within(stay).queryByText(/4,00/)).toBeNull();
  await user.click(within(stay).getByRole('switch', { name: 'Bière artisanale' }));
  expect(ctx.setOptionEnabled).toHaveBeenCalledWith(12, true, 'stay');
});

test('rule 9 — a property that sells nothing but stay-wide articles still has its card, with its own line', () => {
  renderExtras();
  expect(within(cardOf('Aventura Lodge')).getByText('Aucune option propre à ce logement.')).toBeInTheDocument();
});

test('rule 10 — a line a stored fiche sold on a property stays in that property\'s card', () => {
  renderExtras({ form: { selectedOptions: [{ optionId: 12, quantity: 1, propertyId: 1, totalPrice: 4 }] } });
  expect(within(cardOf('La Granja')).getByRole('switch', { name: 'Bière artisanale' })).toBeChecked();
});

test('mandatory lines — the cleaning and the bed linen of a property are locked ON with « Obligatoire »; the counters always show in the linen line', () => {
  const beds = {
    doubleBeds: 3, singleBeds: 1, typed: false, suggestedFor: 6, maxDoubleBeds: 4, maxSingleBeds: 2, suggested: { doubleBeds: 3, singleBeds: 1 },
  };
  renderExtras({
    optionPropertyGroups: [{ ...GRANJA, beds }, LODGE],
    propertyMandatoryLines: [{ optionId: 10, propertyId: 1, mandatory: true }, { optionId: 11, propertyId: 1, mandatory: true }],
  });
  const granja = cardOf('La Granja');
  ['Ménage', 'Linge de lit'].forEach((title) => {
    expect(within(granja).getByRole('switch', { name: title })).toBeChecked();
    expect(within(granja).getByRole('switch', { name: title })).toBeDisabled();
  });
  expect(within(granja).getAllByText('Obligatoire')).toHaveLength(2);
  expect(within(granja).getByLabelText('Lits doubles')).toHaveValue('3');
});

test('rules 12, 16 — a property with no linen option shows its bed counters on its card, under its options', () => {
  const beds = {
    doubleBeds: 0, singleBeds: 4, typed: false, suggestedFor: 4, maxDoubleBeds: 0, maxSingleBeds: 30, cots: null,
  };
  renderExtras({ optionPropertyGroups: [{ ...LODGE, beds }] });
  expect(within(cardOf('Aventura Lodge')).getByLabelText('Lits simples')).toHaveValue('4');
  expect(within(cardOf('Aventura Lodge')).queryByText('Linge de lit')).toBeNull();
});
