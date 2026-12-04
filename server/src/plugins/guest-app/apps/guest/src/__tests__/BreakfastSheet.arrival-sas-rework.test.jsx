// specs/sas/arrival-sas-rework.md rule 26 — the breakfast sheet in two steps: the number of breakfasts (1 to the party), then the composition with N as a HARD ceiling
// per group (the « + » is disabled at N), the bread shown as a line, lowering N lowering the groups, the composition riding the line.
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import BreakfastSheet from '../components/BreakfastSheet';
import { stubApi } from './guestFixtures';

const ITEM = {
  kind: 'breakfast', id: 3, title: 'Petit-déjeuner', priceLabel: '12 €', priceUnitLabel: 'par personne', needsStaff: false, defaultTime: '08:30', maxQuantity: 6,
  mornings: [{ date: '2099-07-07', label: 'mar. 7 juil.' }],
};
const QUOTE = (body) => ({ lines: body.lines, total: 24, totalLabel: '24 €' });

function setup(partySize = 4) {
  stubApi({ 'POST /orders/quote': QUOTE });
  const onAdd = vi.fn();
  render(<BreakfastSheet item={ITEM} partySize={partySize} open onClose={vi.fn()} onAdd={onAdd} />);
  return { onAdd, user: userEvent.setup() };
}
const group = (name) => screen.getByRole('group', { name });
const plus = (name) => within(group(name)).getAllByRole('button', { name: 'Plus' })[0];

describe('BreakfastSheet — two steps and a hard ceiling', () => {
  it('step 1 asks « Combien de petits déjeuners ? » up to the party; « + » is disabled at the party', async () => {
    const { user } = setup(2);
    expect(await screen.findByText('Combien de petits déjeuners ?')).toBeInTheDocument();
    expect(screen.getByText('2 personnes au séjour')).toBeInTheDocument();
    expect(within(group('Combien de petits déjeuners ?')).getByRole('button', { name: 'Plus' })).toBeDisabled();
    await user.click(within(group('Combien de petits déjeuners ?')).getByRole('button', { name: 'Moins' }));
    expect(within(group('Combien de petits déjeuners ?')).getByRole('button', { name: 'Plus' })).toBeEnabled();
  });

  it('step 2: each group stops at N — the « + » is disabled once the group reaches it; the viennoiseries start at N', async () => {
    const { user } = setup(3);
    await user.click(await screen.findByRole('button', { name: 'Continuer' }));
    expect(await screen.findByText('3 petits déjeuners')).toBeInTheDocument();
    // Food starts at 3 / 3: nothing more can be added, céréales included.
    expect(within(group('Viennoiserie ou céréales')).getByText('3 / 3')).toBeInTheDocument();
    within(group('Viennoiserie ou céréales')).getAllByRole('button', { name: 'Plus' }).forEach((b) => expect(b).toBeDisabled());
    // Drinks (milk among them, amended 2026-12-05): 3 coffees fill the group, so tea, chocolate and milk cannot go up.
    const drinks = group('Boisson');
    for (let i = 0; i < 3; i += 1) await user.click(within(drinks).getAllByRole('button', { name: 'Plus' })[0]);
    expect(within(drinks).getByText('3 / 3')).toBeInTheDocument();
    within(drinks).getAllByRole('button', { name: 'Plus' }).forEach((b) => expect(b).toBeDisabled());
    expect(within(drinks).getByText('Lait')).toBeInTheDocument();
    expect(within(drinks).getAllByRole('button', { name: 'Plus' })).toHaveLength(4);
    expect(screen.getByText('1,5 baguettes')).toBeInTheDocument();
  });

  it('lowering N lowers every group above it; the composition rides the line sent to the cart', async () => {
    const { user, onAdd } = setup(4);
    await user.click(await screen.findByRole('button', { name: 'Continuer' }));
    await user.click(await screen.findByRole('button', { name: 'Modifier le nombre' }));
    const count = group('Combien de petits déjeuners ?');
    await user.click(within(count).getByRole('button', { name: 'Moins' }));
    await user.click(within(count).getByRole('button', { name: 'Moins' }));
    await user.click(screen.getByRole('button', { name: 'Continuer' }));
    expect(await screen.findByText('2 petits déjeuners')).toBeInTheDocument();
    expect(within(group('Viennoiserie ou céréales')).getByText('2 / 2')).toBeInTheDocument();
    await user.click(plus('Boisson'));
    await user.type(screen.getByLabelText('Une précision ?'), 'sans gluten');
    await waitFor(() => expect(screen.getByRole('button', { name: /Ajouter · 24 €/ })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: /Ajouter · 24 €/ }));
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'breakfast', persons: 2, composition: expect.objectContaining({ coffee: 1, pastries: 2, note: 'sans gluten' }),
    }));
  });
});
