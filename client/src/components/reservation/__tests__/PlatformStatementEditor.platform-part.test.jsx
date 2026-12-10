// specs/tourist-tax/platform-added-guests-tourist-tax.md rule 3 (amended 2026-12-09, loop 2 finance-devis-c2) — « Reprendre le calcul » reads the platform's own part of the tax
// (the party it sold), never the whole live party: the guests added since are ours and ride the complement.
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';
import PlatformStatementEditor from '../PlatformStatementEditor';

const BOX = { mode: 'platform', label: 'Taxe de séjour retenue par la plateforme', helper: '' };
const props = (pricingQuote) => ({
  form: { platform: 'Canal', platformGrossAmount: 650, platformTouristTaxAmount: '' },
  pricingQuote: { platformStatement: { box: BOX }, ...pricingQuote },
  withDepositCommission: false, locked: false, onApply: vi.fn(), onCancel: vi.fn(), computeCommission: vi.fn(),
  preview: vi.fn().mockResolvedValue({ lines: [], warnings: {}, refusals: {} }),
});

test('added guests: the button reads the platform part (4,80), not the whole party (9,60)', async () => {
  render(<PlatformStatementEditor {...props({ touristTaxOriginalTotal: 9.6, touristTaxPlatformEstimate: 4.8, touristTaxPlatformAmount: 4.8 })} />);
  fireEvent.click(screen.getByRole('button', { name: 'Reprendre le calcul' }));
  expect(await screen.findByDisplayValue(/4[,.]8/)).toBeInTheDocument();
  expect(screen.queryByDisplayValue(/9[,.]6/)).toBeNull();
});

test('no split in the answer: the whole estimate is the platform part', async () => {
  render(<PlatformStatementEditor {...props({ touristTaxOriginalTotal: 4.8 })} />);
  fireEvent.click(screen.getByRole('button', { name: 'Reprendre le calcul' }));
  expect(await screen.findByDisplayValue(/4[,.]8/)).toBeInTheDocument();
});

test('a withheld amount already stated (12): the button offers the estimate (4,80), not the stated amount back', async () => {
  const p = props({ touristTaxOriginalTotal: 9.6, touristTaxPlatformEstimate: 4.8, touristTaxPlatformAmount: 12 });
  p.form.platformTouristTaxAmount = 12;
  render(<PlatformStatementEditor {...p} />);
  fireEvent.click(screen.getByRole('button', { name: 'Reprendre le calcul' }));
  expect(await screen.findByDisplayValue(/4[,.]8/)).toBeInTheDocument();
  expect(screen.queryByDisplayValue(/^12/)).toBeNull();
});
