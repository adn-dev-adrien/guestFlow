// specs/pricing/hourly-absences.md rule 12ter — a breakfast of a closed shop says why, and offers no form.
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import BreakfastSheet from '../components/BreakfastSheet';
import { LangContext } from '../i18n';

const BREAKFAST = {
  kind: 'breakfast', id: 3, title: 'Petit-déjeuner', priceLabel: '12 €', needsStaff: false, maxQuantity: 4, unavailableReason: 'Boutique fermée',
  mornings: [{ date: '2099-07-08', label: 'mer. 8 juil.' }],
};

describe('closed shop during an absence', () => {
  it('rule 12ter: the sheet prints the reason and no morning to pick', () => {
    render(<LangContext.Provider value="fr"><BreakfastSheet item={BREAKFAST} partySize={2} open onClose={vi.fn()} onAdd={vi.fn()} /></LangContext.Provider>);
    expect(screen.getAllByText('Boutique fermée').length).toBeGreaterThan(0);
    expect(screen.queryByText('mer. 8 juil.')).toBeNull();
  });
});
