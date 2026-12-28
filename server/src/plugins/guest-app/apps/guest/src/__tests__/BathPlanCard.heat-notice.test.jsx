// specs/guest-app/guest-app-bath-home-scheduling.md rule 26 — the home's bath card shows the server's heat-up warning, with its clock,
// before the buttons; a card without one shows nothing.
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { baseRoutes, renderApp, stubApi } from './guestFixtures';
import { SHOP_BATH, card, meWith } from './bathPlanFixtures';

const NOTICE = 'Le bain met 5 h à chauffer : réservez votre séance à l’avance.';

describe('bath card heat-up warning', () => {
  it('shows the server’s warning with its clock, above the buttons', async () => {
    stubApi(baseRoutes({ 'GET /me': meWith([card({ notice: NOTICE })]), 'GET /shop': SHOP_BATH }));
    renderApp('/');
    const notice = await screen.findByText(NOTICE);
    const row = notice.closest('.bathcard .notice');
    expect(row).not.toBeNull();
    expect(row.querySelector('svg')).not.toBeNull();
    expect(row.compareDocumentPosition(document.querySelector('.bathcard .acts')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows nothing when the server sends no warning', async () => {
    stubApi(baseRoutes({ 'GET /me': meWith([card({ notice: null })]), 'GET /shop': SHOP_BATH }));
    renderApp('/');
    await screen.findByText('1 h offerte à programmer');
    expect(document.querySelector('.bathcard .notice')).toBeNull();
  });
});
