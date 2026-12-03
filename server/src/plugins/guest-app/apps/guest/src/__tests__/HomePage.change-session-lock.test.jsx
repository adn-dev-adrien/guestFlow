// specs/guest-app/guest-app-bath-home-scheduling.md rule 23 and specs/resources/resource-ignition-task.md rule 9 — « Changer une séance » asks GuestFlow
// whether a session can still be moved before it opens anything: a session being lit, or lit, shows the server's sentence in the app's error component;
// a free one opens the later-only shift (guest-app-arrival-time.md rule 35, the sheet's own suite is BathShiftSheet.change-session); a check that cannot be read never shuts it.
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { OFFLINE, baseRoutes, renderApp, stubApi } from './guestFixtures';
import { SHOP_BATH, SLOTS, card, meWith } from './bathPlanFixtures';

const SENTENCE = 'Le bain est déjà en chauffe : l’heure ne peut plus être changée.';
const SCHEDULED = card({
  state: 'scheduled', title: 'Vos séances', detail: null, ownedMinutes: 0, offeredMinutes: 0,
  upcoming: [{ date: '2099-07-07', start: '18:00', end: '19:00', label: 'mar. 7 juil., 18 h – 19 h' }],
  actions: [{ key: 'add', label: 'Ajouter une heure' }, { key: 'change', label: 'Changer une séance' }],
});
const routes = (check) => baseRoutes({
  'GET /me': meWith([SCHEDULED]), 'GET /shop': SHOP_BATH, 'GET /shop/resources/5/slots': SLOTS, 'GET /shop/resources/5/move-check': check,
});
const change = () => fireEvent.click(screen.getByRole('button', { name: 'Changer une séance' }));

describe('home — « Changer une séance » asks before it opens (rule 23)', () => {
  it('a locked session: the sentence in the error component, the contacts stay closed', async () => {
    const { calls } = stubApi(routes({ movable: false, message: SENTENCE }));
    renderApp('/');
    await screen.findByText('mar. 7 juil., 18 h – 19 h');
    change();
    expect(await screen.findByRole('alert')).toHaveTextContent(SENTENCE);
    expect(screen.queryByRole('heading', { name: 'Changer une séance' })).toBeNull();
    expect(calls.filter((c) => c.path === '/shop/resources/5/move-check')).toHaveLength(1);
  });

  it('a movable session opens the shift sheet and shows no refusal', async () => {
    stubApi({ ...routes({ movable: true, message: null }), 'GET /shop/resources/5/shifts': { movable: true, message: null, targets: [] } });
    renderApp('/');
    await screen.findByText('mar. 7 juil., 18 h – 19 h');
    change();
    expect(await screen.findByRole('heading', { name: 'Changer une séance' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a check that cannot be read still opens the shift: the server refuses a move anyway', async () => {
    stubApi({ ...routes(OFFLINE), 'GET /shop/resources/5/shifts': { movable: true, message: null, targets: [] } });
    renderApp('/');
    await screen.findByText('mar. 7 juil., 18 h – 19 h');
    change();
    expect(await screen.findByRole('heading', { name: 'Changer une séance' })).toBeInTheDocument();
  });
});

describe('home — where the refusal lands (rule 23, loop r5 guest-demo-bath-10)', () => {
  it('the refusal sits after the tiles, right before the tapped card', async () => {
    stubApi(routes({ movable: false, message: SENTENCE }));
    renderApp('/');
    const date = await screen.findByText('mar. 7 juil., 18 h – 19 h');
    change();
    const alert = await screen.findByRole('alert');
    const follows = (a, b) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(screen.getAllByText('Boutique')[0], alert)).toBe(true);
    expect(alert.closest('.pad').nextElementSibling).toContainElement(date);
  });

  it('a fresh /me (language switch) drops the refusal', async () => {
    stubApi(baseRoutes({
      'GET /me': () => structuredClone(meWith([SCHEDULED])), 'GET /shop': SHOP_BATH, 'GET /shop/resources/5/slots': SLOTS,
      'GET /shop/resources/5/move-check': { movable: false, message: SENTENCE },
    }));
    renderApp('/');
    await screen.findByText('mar. 7 juil., 18 h – 19 h');
    change();
    expect(await screen.findByRole('alert')).toHaveTextContent(SENTENCE);
    fireEvent.click(screen.getByRole('button', { name: /^EN,/ }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });
});
