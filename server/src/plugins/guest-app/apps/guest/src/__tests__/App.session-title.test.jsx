// specs/guest-app/guest-app-bath-session-access.md rule 18 — a session is « Mon bain », never « Mon séjour »: the tab title says so, and the timeline's payment step of a session order reads the
// server's « À régler sur place » instead of « Sur votre note ».
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { timelineSteps } from '../components/OrderTimeline';
import fr from '../i18n/fr.json';
import { LODGING, baseRoutes, renderApp, stubApi } from './guestFixtures';

const ME = {
  kind: 'session', mode: 'session', appName: 'Domaine Solio', lodging: { id: -5, name: 'Bain nordique', slug: '' }, language: 'fr', tiles: [], guest: { firstName: 'Marie' },
  session: { startsAt: '2099-07-07T19:00:00+02:00', resourceName: 'Bain nordique', dayLabel: 'mar. 7 juil.', timeLabel: '19 h–21 h', state: 'running', stateLabel: 'En cours', extend: { offered: false } },
};

describe('« Mon bain » wording', () => {
  it('rule 18: the tab is titled « Mon bain » in a session', async () => {
    document.title = 'Mon séjour';
    stubApi(baseRoutes({ 'GET /me': ME, 'GET /lodging': LODGING }));
    renderApp('/');
    await screen.findAllByText(/Bain nordique/);
    await waitFor(() => expect(document.title).toBe('Mon bain'));
  });

  it('rule 18: the payment step of a session order on the spot reads the server’s words, a stay order keeps « Sur votre note »', () => {
    const t = (key) => fr[key];
    const base = { createdAt: '2099-07-07T10:00:00.000Z', payment: 'note', status: 'confirmed' };
    expect(timelineSteps({ ...base, onSiteLabel: 'À régler sur place' }, t, 'fr')[1].title).toBe('À régler sur place');
    expect(timelineSteps(base, t, 'fr')[1].title).toBe('Sur votre note');
  });
});
