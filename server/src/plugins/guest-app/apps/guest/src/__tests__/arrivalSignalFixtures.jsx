// Shared fixtures of the arrival-signal suites (specs/guest-app/guest-app-arrival-signal.md). Not a test file: the `/me.arrivalSignal` states the server words, and a home whose `/me` follows the signal's POST.
import { ME_STAY, LODGING, baseRoutes } from './guestFixtures';
import { CARD_SAID } from './arrivalTimeFixtures';

export const SIGNAL_OPEN = {
  state: 'open', label: 'Signaler mon arrivée', title: 'Vous êtes arrivé ?', detail: 'Arrivée prévue à 16 h',
};
export const SIGNAL_SENT = {
  state: 'sent', label: 'L’équipe est prévenue · 16 h 42', sentAt: '2099-07-07T14:42:00.000Z', sentLabel: '16 h 42', title: 'Vous êtes arrivé ?', detail: 'Arrivée prévue à 16 h',
};

export const SENT_ANSWER = { sentAt: SIGNAL_SENT.sentAt, sentLabel: '16 h 42' };

/** A stay home on its arrival day: `/me` says « open » until the POST answered, then « sent ». `post` overrides the POST's answer (an error, offline…). */
export function signalRoutes({ post = SENT_ANSWER, signal = SIGNAL_OPEN, over = {} } = {}) {
  const state = { sent: false };
  return {
    state,
    routes: baseRoutes({
      'GET /me': () => ({ ...ME_STAY, arrivalTime: CARD_SAID, arrivalSignal: state.sent ? SIGNAL_SENT : signal }),
      'GET /lodging': LODGING,
      'GET /arrival-time': { current: '16:00', currentLabel: '16 h', answered: true, times: [], notes: [] },
      'POST /arrival-signal': () => {
        if (post === SENT_ANSWER) state.sent = true;
        return post;
      },
      ...over,
    }),
  };
}
