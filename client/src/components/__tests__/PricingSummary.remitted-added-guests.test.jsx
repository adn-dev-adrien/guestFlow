// specs/tourist-tax/platform-added-guests-tourist-tax.md rule 3 (amended 2026-12-09, D-L2-3) — on a platform that remits the tax itself, the platform's part is
// struck and the added guests' tax is a distinct line, ours, to collect on site.
import React from 'react';
import { render, screen } from '@testing-library/react';
import PricingSummary from '../PricingSummary';

const QUOTE = {
  nights: 2, nightlyBreakdown: [], totalPrice: 600, finalPrice: 650, optionLines: [], resourceLines: [],
  touristTaxOfferedByPlatform: true, touristTaxTotal: 2.4, touristTaxOriginalTotal: 7.2,
  touristTaxPlatformAmount: 4.8, touristTaxAddedGuestsAmount: 2.4,
};

test('the struck amount is the platform part only, and the added line says it is ours, on site', () => {
  render(<PricingSummary quote={QUOTE} form={{}} />);
  expect(screen.getByText(/4,80/)).toBeInTheDocument();
  expect(screen.queryByText(/7,20/)).not.toBeInTheDocument();
  expect(screen.getByText('Complément de taxe de séjour')).toBeInTheDocument();
  expect(screen.getByText('Voyageurs ajoutés, à régler sur place')).toBeInTheDocument();
  expect(screen.queryByText('Comprise dans la taxe ci-dessus')).not.toBeInTheDocument();
});
