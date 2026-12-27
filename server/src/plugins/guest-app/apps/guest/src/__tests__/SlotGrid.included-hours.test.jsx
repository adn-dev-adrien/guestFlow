// specs/guest-app/guest-app-bath-home-scheduling.md rule 24 (loop dec3 guest-shop-9) — « Offert » only on the hours the stay still includes: the picked slots use `includedMinutes`
// from the earliest on, and a slot beyond it reads the price it costs (`fullPriceLabel`).
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import SlotGrid from '../components/SlotGrid';

const slot = (start, end) => ({ start, end, state: 'free', priceLabel: 'Offert', fullPriceLabel: '30 €' });
const DAYS = [{ date: '2099-07-07', label: 'mar. 7 juil.', available: true, slots: [slot('10:00', '11:00'), slot('12:00', '13:00')] }];
const draw = (selected, includedMinutes) => render(<SlotGrid days={DAYS} day="2099-07-07" onDay={() => {}} selected={new Set(selected)} onToggle={() => {}} includedMinutes={includedMinutes} />);

describe('SlotGrid — included hours', () => {
  it('with one hour included and nothing picked, every slot is still offered', () => {
    draw([], 60);
    expect(screen.getAllByText('Offert')).toHaveLength(2);
  });

  it('two picked slots with one hour included: only the earlier is « Offert », the other costs its price', () => {
    draw(['2099-07-07|12:00|13:00', '2099-07-07|10:00|11:00'], 60);
    expect(screen.getByText('10 h – 11 h').closest('button')).toHaveTextContent('Offert');
    expect(screen.getByText('12 h – 13 h').closest('button')).toHaveTextContent('30 €');
  });

  it('one picked slot uses the hour: the slot left to pick shows its price', () => {
    draw(['2099-07-07|10:00|11:00'], 60);
    expect(screen.getByText('12 h – 13 h').closest('button')).toHaveTextContent('30 €');
  });

  it('without the server state the server\'s own label stands', () => {
    draw(['2099-07-07|10:00|11:00', '2099-07-07|12:00|13:00'], null);
    expect(screen.getAllByText('Offert')).toHaveLength(2);
  });
});
