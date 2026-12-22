// specs/guest-app/guest-app-baby-bed-offer.md rules 3-4, 6-7 — the card in the server's words: no stepper at one cot, a stepper bounded by the server's ceiling, the total on the button,
// the refusal in place of the button, the confirmation once booked, absent when the server sends nothing.
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import BabyBedOfferCard from '../components/BabyBedOfferCard';
import { ApiError } from '../services/api';

const offer = (max, over = {}) => ({
  eyebrow: 'Pour bébé',
  text: 'Un lit bébé peut être installé pour votre arrivée.',
  unitPriceLabel: '5,00 € le lit pour le séjour',
  max,
  totals: Array.from({ length: max }, (_, i) => ({ count: i + 1, label: `Réserver · ${(i + 1) * 5},00 €` })),
  ...over,
});

describe('BabyBedOfferCard', () => {
  it('says the sentence and the unit price, with no stepper when one cot is the ceiling', () => {
    render(<BabyBedOfferCard offer={offer(1)} onBook={vi.fn()} />);
    expect(screen.getByText('Pour bébé')).toBeInTheDocument();
    expect(screen.getByText('Un lit bébé peut être installé pour votre arrivée.')).toBeInTheDocument();
    expect(screen.getByText('5,00 € le lit pour le séjour')).toBeInTheDocument();
    expect(screen.queryByRole('group')).toBeNull();
    expect(screen.getByRole('button', { name: 'Réserver · 5,00 €' })).toBeInTheDocument();
  });

  it('bounds the stepper by the server ceiling and carries the total of the chosen count on the button', async () => {
    const user = userEvent.setup();
    const onBook = vi.fn().mockResolvedValue(undefined);
    render(<BabyBedOfferCard offer={offer(2)} onBook={onBook} />);
    const more = screen.getByRole('button', { name: 'Plus' });
    await user.click(more);
    expect(more).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Réserver · 10,00 €' }));
    expect(onBook).toHaveBeenCalledWith(2);
  });

  it('says what is left in place of the button when the stock moved, lowers the ceiling and keeps the card', async () => {
    const user = userEvent.setup();
    const onBook = vi.fn().mockRejectedValue(new ApiError(409, 'COTS_UNAVAILABLE', 'Il ne reste que 1 lit bébé pour vos dates.', { left: 1 }));
    render(<BabyBedOfferCard offer={offer(3)} onBook={onBook} />);
    await user.click(screen.getByRole('button', { name: 'Plus' }));
    await user.click(screen.getByRole('button', { name: 'Réserver · 10,00 €' }));
    expect(await screen.findByText('Il ne reste que 1 lit bébé pour vos dates.')).toBeInTheDocument();
    expect(screen.queryByRole('group')).toBeNull();
    expect(screen.getByRole('button', { name: 'Réserver · 5,00 €' })).toBeInTheDocument();
  });

  it('keeps the card with the sentence and no button when no cot is left', async () => {
    const user = userEvent.setup();
    const onBook = vi.fn().mockRejectedValue(new ApiError(409, 'COTS_UNAVAILABLE', 'Plus aucun lit bébé n’est disponible pour vos dates.', { left: 0 }));
    render(<BabyBedOfferCard offer={offer(1)} onBook={onBook} />);
    await user.click(screen.getByRole('button', { name: 'Réserver · 5,00 €' }));
    expect(await screen.findByText('Plus aucun lit bébé n’est disponible pour vos dates.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Réserver/ })).toBeNull();
  });

  it('reads the home again when the server closed the offer, without a message', async () => {
    const user = userEvent.setup();
    const onClosed = vi.fn().mockResolvedValue(undefined);
    render(<BabyBedOfferCard offer={offer(1)} onBook={vi.fn().mockRejectedValue(new ApiError(409, 'OFFER_CLOSED', 'x'))} onClosed={onClosed} />);
    await user.click(screen.getByRole('button', { name: 'Réserver · 5,00 €' }));
    await waitFor(() => expect(onClosed).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('gives way to the confirmation once booked, even when the server no longer sends an offer', () => {
    render(<BabyBedOfferCard offer={null} confirmation="Lit bébé réservé · 5,00 € ajoutés à votre note" onBook={vi.fn()} />);
    expect(screen.getByRole('status')).toHaveTextContent('Lit bébé réservé · 5,00 € ajoutés à votre note');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('draws nothing without an offer or a confirmation', () => {
    const { container } = render(<BabyBedOfferCard offer={null} onBook={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });
});
