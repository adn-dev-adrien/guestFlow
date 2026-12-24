// specs/guest-app/guest-app-party-and-beds.md rules 16-20, 22-24, 27 — the page « Couchages »: a tap assigns a bed for its places (or what is left), a double goes 2 → 1 → free,
// nobody is placed beyond the travellers, the extra beds appear only when the regular beds no longer suffice, the validation waits for everyone, a frozen plan is read-only.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { baseRoutes, renderApp, stubApi } from './guestFixtures';
import { SAVED, page } from './bedPlanFixtures';

const open = async (data, extra = {}) => {
  const api = stubApi(baseRoutes({ 'GET /beds': data, ...extra }));
  renderApp('/couchages');
  await screen.findByRole('button', { name: /Lit double, Chambre Marron/ });
  return api;
};
const bedButton = (name) => screen.getByRole('button', { name });
const MARRON = (state) => `Lit double, Chambre Marron : ${state}`;

describe('BedPlanPage — the tap cycle', () => {
  it('a double takes its two places, then one, then is freed', async () => {
    const user = userEvent.setup();
    await open(page());
    await user.click(bedButton(MARRON('libre')));
    expect(bedButton(MARRON('2 personnes'))).toBeInTheDocument();
    await user.click(bedButton(MARRON('2 personnes')));
    expect(bedButton(MARRON('1 personne'))).toBeInTheDocument();
    await user.click(bedButton(MARRON('1 personne')));
    expect(bedButton(MARRON('libre'))).toBeInTheDocument();
  });

  it('takes only what is left when fewer travellers remain', async () => {
    const user = userEvent.setup();
    await open(page({ travellers: 3 }));
    await user.click(bedButton(MARRON('libre')));
    await user.click(bedButton('Lit double, Chambre Verte : libre'));
    expect(bedButton('Lit double, Chambre Verte : 1 personne')).toBeInTheDocument();
    expect(screen.getByText('3 / 3 voyageurs placés')).toBeInTheDocument();
  });

  it('says nothing is left when everyone is placed, and changes nothing', async () => {
    const user = userEvent.setup();
    await open(page({ travellers: 2 }));
    await user.click(bedButton(MARRON('libre')));
    await user.click(bedButton('Lit double, Chambre Verte : libre'));
    expect(screen.getByRole('status')).toHaveTextContent('Tous les voyageurs sont placés : libérez un lit d’abord.');
    expect(bedButton('Lit double, Chambre Verte : libre')).toBeInTheDocument();
  });

  it('shows the extra beds only when the travellers left outnumber the places of the regular beds entirely free', async () => {
    const user = userEvent.setup();
    await open(page({ travellers: 7 }));
    await user.click(screen.getByRole('button', { name: /^Grenier/ }));
    expect(screen.queryByRole('button', { name: /Lit d’appoint/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: /^1er étage/ }));
    // A double held by one person counts as taken: 7 - 1 = 6 to place against 5 regular places entirely free.
    await user.click(bedButton(MARRON('libre')));
    await user.click(bedButton(MARRON('2 personnes')));
    expect(screen.getByText(/Les lits ne suffisent plus : des lits d’appoint apparaissent \(Dortoir\)\./)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Grenier/ }));
    expect(screen.getByRole('button', { name: 'Lit d’appoint, Dortoir : libre' })).toBeInTheDocument();
  });

  it('rule 20 — notes the bunk beds: nothing blocked, a sentence', async () => {
    await open(page());
    expect(screen.getByText('Lits superposés : le lit du haut, à partir de 6 ans.')).toBeInTheDocument();
  });

  it('« Proposer une répartition » fills the plan from the server\'s suggestion', async () => {
    const user = userEvent.setup();
    await open(page());
    await user.click(screen.getByRole('button', { name: 'Proposer une répartition' }));
    expect(bedButton(MARRON('2 personnes'))).toBeInTheDocument();
    expect(bedButton('Lits superposés, Chambre Verte : 1 personne')).toBeInTheDocument();
    expect(screen.getByText('5 / 5 voyageurs placés')).toBeInTheDocument();
  });
});

describe('BedPlanPage — validation', () => {
  it('waits for every traveller, then sends the beds and the message the server judges', async () => {
    const user = userEvent.setup();
    const api = await open(page(), { 'PUT /beds': () => SAVED });
    const validate = screen.getByRole('button', { name: 'Valider la répartition' });
    expect(validate).toBeDisabled();
    expect(screen.getByText('encore 5')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Proposer une répartition' }));
    await user.type(screen.getByLabelText('Un message pour nous ? (facultatif)'), '  Mamie se lève tôt ');
    expect(validate).toBeEnabled();
    await user.click(validate);
    await screen.findByText(SAVED.notice);
    const put = api.calls.find((c) => c.method === 'PUT');
    expect(put.body).toEqual({ beds: { m1: 2, v1: 2, v2: 1 }, cots: {}, message: 'Mamie se lève tôt' });
    expect(screen.getByText('lit double ×2')).toBeInTheDocument();
    expect(screen.getByText('Votre message : « Mamie se lève tôt »')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Modifier' }));
    expect(bedButton(MARRON('2 personnes'))).toBeInTheDocument();
  });

  it('the server\'s refusal is said on the page and the draft is kept', async () => {
    const user = userEvent.setup();
    await open(page(), { 'PUT /beds': { status: 400, error: { code: 'BEDS_INVALID', message: 'Placez exactement tous les voyageurs du séjour.' } } });
    await user.click(screen.getByRole('button', { name: 'Proposer une répartition' }));
    await user.click(screen.getByRole('button', { name: 'Valider la répartition' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Placez exactement tous les voyageurs du séjour.');
    expect(bedButton(MARRON('2 personnes'))).toBeInTheDocument();
  });

  it('the cots go room by room, bounded by the room and by the cots left, and the validation waits for them', async () => {
    const user = userEvent.setup();
    await open(page({ babies: 2, babyBeds: 2, cotsToPlace: 2 }));
    await user.click(screen.getByRole('button', { name: 'Proposer une répartition' }));
    const validate = screen.getByRole('button', { name: 'Valider la répartition' });
    expect(validate).toBeDisabled();
    expect(screen.getByText('Choisissez la chambre des lits bébé.')).toBeInTheDocument();
    const marron = within(screen.getByRole('group', { name: 'Chambre Marron' }));
    await user.click(marron.getByRole('button', { name: 'Plus' }));
    expect(marron.getByRole('button', { name: 'Plus' })).toBeDisabled();
    const verte = within(screen.getByRole('group', { name: 'Chambre Verte' }));
    await user.click(verte.getByRole('button', { name: 'Plus' }));
    expect(verte.getByRole('button', { name: 'Plus' })).toBeDisabled();
    expect(validate).toBeEnabled();
  });
});

describe('BedPlanPage — cots beyond the plan', () => {
  it('only the cots the plan holds are to be placed, and the server\'s sentence says who installs the rest', async () => {
    const user = userEvent.setup();
    await open(page({
      babies: 3, babyBeds: 3, cotsToPlace: 2, cotsSurplusSentence: '1 lit bébé sera installé par nos soins.', suggestion: { beds: { m1: 2, v1: 2, v2: 1 }, cots: { marron: 1, verte: 1 } },
    }));
    expect(screen.getByText('1 lit bébé sera installé par nos soins.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Proposer une répartition' }));
    expect(screen.getByRole('button', { name: 'Valider la répartition' })).toBeEnabled();
  });
});

describe('BedPlanPage — frozen and refused', () => {
  it('after the freeze the page is read-only: the server\'s sentence, the message, no button', async () => {
    await open(page({ frozen: true, frozenSentence: 'Figé depuis le 24 décembre : les lits sont en préparation.', assignment: { beds: { m1: 2 }, cots: {}, message: 'Mamie se lève tôt', validatedAt: 'x' } }));
    expect(screen.getByText('Figé depuis le 24 décembre : les lits sont en préparation.')).toBeInTheDocument();
    expect(bedButton(MARRON('2 personnes'))).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Valider la répartition' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Proposer une répartition' })).toBeNull();
    expect(screen.getByText('Mamie se lève tôt')).toBeInTheDocument();
  });

  it('a plan that moved under the guest is read again and the draft restarts from it', async () => {
    const user = userEvent.setup();
    let reads = 0;
    const { calls } = stubApi(baseRoutes({
      'GET /beds': () => { reads += 1; return reads === 1 ? page() : page({ planChanged: true }); },
      'PUT /beds': { status: 409, error: { code: 'BEDS_PLAN_CHANGED', message: 'Le plan des couchages a changé : reprenez la répartition.' } },
    }));
    renderApp('/couchages');
    await screen.findByRole('button', { name: /Lit double, Chambre Marron/ });
    await user.click(screen.getByRole('button', { name: 'Proposer une répartition' }));
    await user.click(screen.getByRole('button', { name: 'Valider la répartition' }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'GET' && c.path === '/beds')).toHaveLength(2));
    expect(await screen.findByText('Le plan des couchages du logement a changé : placez à nouveau vos voyageurs.')).toBeInTheDocument();
    expect(bedButton(MARRON('libre'))).toBeInTheDocument();
  });

  it('a stay without the page goes back to the home', async () => {
    stubApi(baseRoutes({ 'GET /beds': { status: 404, error: { code: 'BEDS_NOT_OFFERED', message: 'non' } } }));
    renderApp('/couchages');
    await waitFor(() => expect(screen.queryByRole('button', { name: /Lit double/ })).toBeNull());
    expect(await screen.findByText('Marie', { exact: false })).toBeInTheDocument();
  });
});
