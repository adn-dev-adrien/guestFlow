// specs/guest-app/guest-app-arrival-signal.md rules 3-4, 6 — « Mon bain »: the button under the hours of « Ma séance », then the sent line; the same confirmation as the stay’s.
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SessionCard from '../components/SessionCard';
import { LODGING, baseRoutes, renderApp, stubApi } from './guestFixtures';
import { SENT_ANSWER, SIGNAL_OPEN, SIGNAL_SENT } from './arrivalSignalFixtures';

afterEach(() => vi.unstubAllGlobals());

const CARD = {
  resourceName: 'Bain nordique',
  dayLabel: 'mar. 7 juil.',
  timeLabel: '19 h–21 h',
  people: 2,
  state: 'ready',
  stateLabel: 'Prêt',
  extend: { offered: false, reason: 'ENDED' },
};
const OPEN = { state: 'open', label: SIGNAL_OPEN.label };
const SENT = { state: 'sent', label: SIGNAL_SENT.label, sentAt: SIGNAL_SENT.sentAt, sentLabel: '16 h 42' };

describe('SessionCard — « Signaler mon arrivée »', () => {
  it('rule 4: the button sits under the hours and calls onSignal', () => {
    const onSignal = vi.fn();
    render(<SessionCard card={{ ...CARD, arrivalSignal: OPEN }} onExtend={() => {}} onSignal={onSignal} />);
    fireEvent.click(screen.getByRole('button', { name: 'Signaler mon arrivée' }));
    expect(onSignal).toHaveBeenCalledTimes(1);
  });

  it('rule 6: once sent, the line and no button', () => {
    render(<SessionCard card={{ ...CARD, arrivalSignal: SENT }} onExtend={() => {}} />);
    expect(screen.getByText('L’équipe est prévenue · 16 h 42')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Signaler mon arrivée' })).toBeNull();
  });

  it('rule 3: no arrivalSignal on the card, nothing drawn', () => {
    render(<SessionCard card={CARD} onExtend={() => {}} />);
    expect(screen.queryByRole('button', { name: 'Signaler mon arrivée' })).toBeNull();
    expect(screen.queryByText(/L’équipe est prévenue/)).toBeNull();
  });

  it('rules 5-6: on the home of « Mon bain », the tap asks, « Confirmer » posts and « Ma séance » reads the sent line', async () => {
    const state = { sent: false };
    const me = {
      kind: 'session', mode: 'session', appName: 'Domaine Solio', lodging: { id: -5, name: 'Bain nordique', slug: '' }, language: 'fr', guest: { firstName: 'Marie' },
      tiles: [{ key: 'booklet', label: 'Livret', order: 0 }],
    };
    const cardNow = () => ({ ...CARD, arrivalSignal: state.sent ? SENT : OPEN });
    const { calls } = stubApi(baseRoutes({
      'GET /me': () => ({ ...me, session: cardNow() }),
      'GET /lodging': { ...LODGING, name: 'Bain nordique', modules: [{ key: 'session', label: 'Ma séance', order: 0 }, { key: 'booklet', label: 'Livret', order: 1 }], wifi: undefined },
      'GET /me/session': () => cardNow(),
      'POST /arrival-signal': () => { state.sent = true; return SENT_ANSWER; },
    }));
    renderApp('/');
    fireEvent.click(await screen.findByRole('button', { name: 'Signaler mon arrivée' }));
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmer' }));
    expect(await screen.findByText('L’équipe est prévenue · 16 h 42')).toBeInTheDocument();
    expect(calls.filter((c) => c.method === 'POST' && c.path === '/arrival-signal')).toHaveLength(1);
  });
});
