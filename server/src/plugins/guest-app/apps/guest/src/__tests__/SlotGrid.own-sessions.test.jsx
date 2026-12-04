// specs/guest-app/guest-app-feedback-4-14.md rules 2-5 — the guest's own bath sessions in the grid: « Votre séance » first on its day, « Déplacer » while movable,
// the day chip's « Réservé », and the calendar shown on the day the server named even when nothing is left to book.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import SlotGrid from '../components/SlotGrid';

const OWN = (over = {}) => ({ id: 'own-1', start: '18:00', end: '19:00', label: 'Votre séance', movable: true, ...over });
const free = { start: '12:00', end: '13:00', state: 'free', band: 'day', priceLabel: 'Offert' };
const DAYS = [
  { date: '2099-07-07', label: 'mar. 7 juil.', available: true, own: [], slots: [free] },
  { date: '2099-07-08', label: 'mer. 8 juil.', available: true, own: [OWN()], slots: [free] },
  { date: '2099-07-09', label: 'jeu. 9 juil.', available: false, reasonLabel: 'Le bain est fermé', own: [], slots: [] },
];
const grid = (props = {}) => render(<SlotGrid days={DAYS} day="2099-07-08" onDay={() => {}} selected={new Set()} onToggle={() => {}} onOwn={() => {}} {...props} />);

describe('SlotGrid — the guest\'s own sessions', () => {
  it('rule 2: the own session is drawn first on its day, as « Votre séance », beside the free slots', () => {
    grid();
    expect(screen.getByText('Votre séance')).toBeInTheDocument();
    expect(screen.getByText('18 h – 19 h')).toBeInTheDocument();
    expect(screen.getByText('12 h – 13 h')).toBeInTheDocument();
    expect(document.querySelector('.slots').firstElementChild).toHaveClass('own');
  });

  it('rule 3: the chip of a day holding a session says « Réservé »; the others do not', () => {
    grid();
    expect(screen.getByRole('button', { name: /mer\. 8 juil\. · Réservé/ })).toBeInTheDocument();
    expect(screen.getAllByText('Réservé')).toHaveLength(1);
  });

  it('rule 4: a movable session is a button « Déplacer » that hands the session and its day back', async () => {
    const onOwn = vi.fn();
    grid({ onOwn });
    await userEvent.setup().click(screen.getByRole('button', { name: /Votre séance/ }));
    expect(screen.getByText('Déplacer')).toBeInTheDocument();
    expect(onOwn).toHaveBeenCalledWith(expect.objectContaining({ id: 'own-1' }), expect.objectContaining({ date: '2099-07-08' }));
  });

  it('rule 4: a session that can no longer move is drawn but is not a button', () => {
    grid({ days: [{ ...DAYS[1], own: [OWN({ movable: false })] }] });
    expect(screen.getByText('Votre séance')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Votre séance/ })).toBeNull();
    expect(screen.queryByText('Déplacer')).toBeNull();
  });

  it('rule 5: the day the server opens on is shown even when nothing is left to book: its reason is said', () => {
    grid({ day: '2099-07-09' });
    expect(screen.getByText('Le bain est fermé')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /jeu\. 9 juil\./ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('rule 3: a day with nothing left to book but one of the guest\'s sessions can still be picked', async () => {
    const onDay = vi.fn();
    grid({ days: [DAYS[0], { ...DAYS[2], own: [OWN({ id: 'own-2' })] }], onDay });
    const chip = screen.getByRole('button', { name: /jeu\. 9 juil\./ });
    expect(chip).toBeEnabled();
    await userEvent.setup().click(chip);
    expect(onDay).toHaveBeenCalledWith('2099-07-09');
  });
});
