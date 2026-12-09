// specs/reservations/composed-stay-solo-parity.md rules 5bis, 5quater, 11 — a composed stay shows the extra-guest surcharge as one row per property (the server's caption,
// the one-property « Offrir » toggle), and the stay's early arrival / late departure with the amount of each property under it.
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';

import PricingSummary from '../PricingSummary';

const FORM = {
  startDate: '2099-09-15', endDate: '2099-09-17', finalPrice: 900, customPrice: '', platform: 'direct', touristTaxTotal: 0,
  depositAmount: 0, balanceAmount: 900, cautionAmount: 0, depositPaid: 0, balancePaid: 0, selectedOptions: [],
};
const COMPOSITION = {
  plugin: 'domain-privatization',
  lines: [
    { kind: 'property', key: 'property-1', propertyId: 1, label: 'La Granja', detail: '2 nuits · saison Moyenne', amount: 668, tag: 'Occupé' },
    {
      kind: 'extraGuests', key: 'extra-guests-1', propertyId: 1, label: 'Surcoût voyageurs — La Granja', detail: '1 pers. au-delà de 10 incluses × 25,00 €/nuit × 2 nuits', amount: 50, offered: false,
    },
    { kind: 'property', key: 'property-2', propertyId: 2, label: 'Estiva', detail: '2 nuits', amount: 272, tag: 'Occupé' },
    {
      kind: 'extraGuests', key: 'extra-guests-2', propertyId: 2, label: 'Surcoût voyageurs — Estiva', detail: '3 pers. au-delà de 2 incluses — 15,00 € la 1ʳᵉ nuit, puis 8,00 €/nuit', amount: 69, offered: true,
    },
  ],
  touristTax: { perProperty: [] },
  info: [],
};
const QUOTE = {
  finalPrice: 900, totalStayPrice: 900, nights: 2, touristTaxTotal: 0, touristTaxOriginalTotal: 0, resourceLines: [], composition: COMPOSITION, optionLines: [],
};
const show = (props = {}, quote = QUOTE, form = FORM) => render(
  <PricingSummary
    quote={quote}
    form={form}
    selectedProperty={{ name: 'La Granja' }}
    offeredOptionIds={new Set()}
    propertyOptions={[]}
    availableResources={[]}
    parsedTotalPrice={900}
    accommodationDiscountedPriceDisplay="900.00"
    onToggleExtraGuestOffered={vi.fn()}
    {...props}
  />,
);

test('rule 5bis — the property line carries its nights only; its surcharge is a row of its own with the server\'s caption', () => {
  show();
  expect(screen.getByText('2 nuits · saison Moyenne')).toBeInTheDocument();
  expect(screen.queryByText(/pers\. sup\./)).toBeNull();
  expect(screen.getByText('Surcoût voyageurs — La Granja')).toBeInTheDocument();
  expect(screen.getByText('1 pers. au-delà de 10 incluses × 25,00 €/nuit × 2 nuits')).toBeInTheDocument();
  expect(screen.getByText('3 pers. au-delà de 2 incluses — 15,00 € la 1ʳᵉ nuit, puis 8,00 €/nuit')).toBeInTheDocument();
});

test('rule 5quater — each property has its own « Offrir » toggle: it names the property and the new state', async () => {
  const onToggle = vi.fn();
  show({ onToggleCompositionSurchargeOffered: onToggle });
  await userEvent.click(screen.getByRole('button', { name: 'Offrir' }));
  expect(onToggle).toHaveBeenCalledWith(1, true);
  await userEvent.click(screen.getByRole('button', { name: '✓ Offert' }));
  expect(onToggle).toHaveBeenLastCalledWith(2, false);
});

test('rule 5quater — under a negotiated price the rows stay in the struck detail, without a toggle', () => {
  show({}, QUOTE, { ...FORM, customPrice: 800 });
  expect(screen.getByText('Surcoût voyageurs — La Granja')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Offrir' })).toBeNull();
});

test('rule 11 — the stay\'s early arrival shows each property\'s amount under it', () => {
  const quote = {
    ...QUOTE,
    optionLines: [{
      optionId: 40, stayWide: true, title: 'Arrivée anticipée', quantity: 1, totalPrice: 171, autoOptionType: 'early_check_in', autoEnabled: 1, autoExtraHours: 2,
      perProperty: [{ propertyId: 1, propertyName: 'Granja', amount: 111.33 }, { propertyId: 2, propertyName: 'Estiva', amount: 59.67 }],
    }],
  };
  show({ propertyOptions: [{ id: 40, title: 'Arrivée anticipée', price: 0, priceType: 'per_stay', autoOptionType: 'early_check_in', autoEnabled: 1, stayWide: 1 }] }, quote);
  const detail = screen.getByTestId('timed-per-property');
  expect(within(detail).getByText(/Granja 111,33\s€ · Estiva 59,67\s€/)).toBeInTheDocument();
  // Each property has its own hours: one « 2h suppl. » for all of them would be wrong for the property arriving 1 h early.
  expect(screen.queryByText(/h suppl\./)).toBeNull();
});
