// specs/guest-app/guest-app-party-and-beds.md rules 40-41 — the three-sleeper bunk: a tap gives it up to 3 persons, each further tap takes one away, and the age note shows.
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { baseRoutes, renderApp, stubApi } from './guestFixtures';
import { bed, page } from './bedPlanFixtures';

it('a free bunk of three takes 3, then 2, 1, free', async () => {
  const user = userEvent.setup();
  const floors = [{ id: 'f', name: '', rooms: [{ id: 'r', name: 'Dortoir', cots: 0, note: null, beds: [{ ...bed('b', 'bunk'), type: 'bunk3', places: 3 }] }] }];
  stubApi(baseRoutes({ 'GET /beds': page({ floors }) }));
  renderApp('/couchages');
  const state = (s) => screen.getByRole('button', { name: `Lits superposés à 3 couchages, Dortoir : ${s}` });
  await screen.findByRole('button', { name: /à 3 couchages/ });
  expect(screen.getByText('Lits superposés : le lit du haut, à partir de 6 ans.')).toBeInTheDocument();
  for (const next of ['3 personnes', '2 personnes', '1 personne', 'libre']) {
    // eslint-disable-next-line no-await-in-loop
    await user.click(screen.getByRole('button', { name: /à 3 couchages/ }));
    expect(state(next)).toBeInTheDocument();
  }
});
