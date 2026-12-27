import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import PrepaidBadges from '../PrepaidBadges';

// specs/gift-vouchers/voucher-paid-badge.md rule 1 — the client renders the server's text, nothing else.
describe('PrepaidBadges', () => {
  it('renders one badge per entry with the server text', () => {
    render(<PrepaidBadges prepaid={[{ label: 'Bon cadeau', amountCents: 12000, text: 'Bon cadeau · 120 €' }, { label: 'Carte', amountCents: 500, text: 'Carte · 5 €' }]} />);
    expect(screen.getByText('Bon cadeau · 120 €')).toBeTruthy();
    expect(screen.getByText('Carte · 5 €')).toBeTruthy();
  });

  it('rule 6 — a read-only success badge: no button, no link', () => {
    render(<PrepaidBadges prepaid={[{ label: 'Bon cadeau', amountCents: 12000, text: 'Bon cadeau · 120 €' }]} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('renders nothing when empty or absent', () => {
    const { container } = render(<><PrepaidBadges prepaid={[]} /><PrepaidBadges /></>);
    expect(container.innerHTML).toBe('');
  });
});
