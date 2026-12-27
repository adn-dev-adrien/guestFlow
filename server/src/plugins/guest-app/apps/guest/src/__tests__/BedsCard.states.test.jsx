// specs/guest-app/guest-app-party-and-beds.md rules 15, 27-29 — the home card says the server's sentence and hint, and carries the one button the server allows (none once the plan is closed).
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import BedsCard from '../components/BedsCard';

const card = (over) => ({ state: 'todo', text: 'Qui dort où ? Placez vos 8 voyageurs, les lits seront faits pour vous.', hint: 'Avant le 24 décembre.', cta: 'Répartir les couchages', ...over });

describe('BedsCard', () => {
  it('asks, with its hint and a filled button that opens the page', async () => {
    const onOpen = vi.fn();
    render(<BedsCard card={card()} onOpen={onOpen} />);
    expect(screen.getByText('Qui dort où ? Placez vos 8 voyageurs, les lits seront faits pour vous.')).toBeInTheDocument();
    expect(screen.getByText('Avant le 24 décembre.')).toBeInTheDocument();
    const button = screen.getByRole('button', { name: 'Répartir les couchages' });
    expect(button).not.toHaveClass('ghost');
    await userEvent.click(button);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('once validated reads the check and offers a quiet « Voir ou modifier »', () => {
    render(<BedsCard card={card({ state: 'done', text: '✓ 8 voyageurs répartis dans 4 chambres', hint: 'Modifiable jusqu’au 24 décembre.', cta: 'Voir ou modifier' })} onOpen={() => {}} />);
    expect(screen.getByText('✓ 8 voyageurs répartis dans 4 chambres')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Voir ou modifier' })).toHaveClass('ghost');
  });

  it('a closed plan has a sentence and no button', () => {
    render(<BedsCard card={card({ state: 'closed', text: 'La répartition est close : les lits sont préparés d’après votre réservation.', hint: null, cta: null })} onOpen={() => {}} />);
    expect(screen.getByText(/La répartition est close/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('draws nothing without a card', () => {
    const { container } = render(<BedsCard card={null} onOpen={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });
});
