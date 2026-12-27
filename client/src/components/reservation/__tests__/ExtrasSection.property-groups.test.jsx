// specs/reservations/multi-property-stays.md rules 13, 15, 17 — « Options et ressources » of a composed fiche: one group per property included (its own
// catalogue, its own defaults, the people placed there), every toggle naming its property, a last « Options du séjour » card (composed-stay-shared-options rule 9) with the locked « Obligatoire »
// forfait, and none of the linen card's single/double bed inputs. A group's defaults are applied once, when the group appears.
import React from 'react';
import { render, fireEvent, screen, within, renderHook, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { ReservationFormProvider } from '../ReservationFormContext';
import ExtrasSection from '../ExtrasSection';
import useComposedOptionDefaults from '../../../hooks/useComposedOptionDefaults';
import { makeMockContext } from './mockReservationForm';

// Every plugin active — the Solio configuration these tests describe (specs/plugins/plugins-phase-0-foundation.md).
vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));

const CLEANING = { id: 10, title: 'Ménage', price: 90, priceType: 'per_stay', autoOptionType: 'cleaning' };
const LODGE_CLEANING = { ...CLEANING, price: 60 };
const LINEN = { id: 11, title: 'Linge de lit', price: 15, priceType: 'per_person', countsAsBedLinen: 1 };
const BREAKFAST = { id: 12, title: 'Petit-déjeuner', price: 12, priceType: 'per_person_per_night' };

const GRANJA = {
  propertyId: 1, name: 'La Granja', adults: 5, children: 1, babies: 0, persons: 6, defaults: [],
  catalogue: { options: [CLEANING, LINEN], optionGroups: null },
};
const LODGE = {
  propertyId: 2, name: 'Aventura Lodge', adults: 2, children: 0, babies: 0, persons: 2, defaults: [{ optionId: 11, quantity: 1, offered: true }],
  catalogue: { options: [LODGE_CLEANING, LINEN, BREAKFAST], optionGroups: null },
};
const FORFAIT = { optionId: 99, title: 'Forfait privatisation', totalPrice: 450, mandatory: true };

function renderExtras(overrides) {
  const ctx = makeMockContext({
    stayComposed: true,
    composedLeadId: 1,
    optionPropertyGroups: [GRANJA, LODGE],
    mandatoryOptionLines: [],
    setOptionInComplement: vi.fn(),
    ...overrides,
  });
  render(<ReservationFormProvider value={ctx}><ExtrasSection /></ReservationFormProvider>);
  // hourly-gift-9 — a card being created is one line, except the lead's: these tests read the rows, so they open the others.
  screen.queryAllByRole('button', { name: 'Modifier' }).forEach((button) => fireEvent.click(button));
  return ctx;
}
const groupOf = (name) => screen.getAllByTestId('option-property-card').find((g) => within(g).queryByRole('heading', { name }));

test('rule 15 — one group per property, headed by its name, each listing that property\'s catalogue only', () => {
  renderExtras();
  expect(screen.getAllByTestId('option-property-card')).toHaveLength(2);
  expect(within(groupOf('La Granja')).getByText('Ménage')).toBeInTheDocument();
  expect(within(groupOf('La Granja')).getByText('Linge de lit')).toBeInTheDocument();
  expect(within(groupOf('La Granja')).queryByText('Petit-déjeuner')).toBeNull();
  expect(within(groupOf('Aventura Lodge')).getByText('Petit-déjeuner')).toBeInTheDocument();
  expect(within(groupOf('Aventura Lodge')).queryByText(/90,00/)).toBeNull();
  expect(within(groupOf('Aventura Lodge')).getByText(/60,00/)).toBeInTheDocument();
});

test('rule 15 — a toggle names the property of its group; the same article on two properties are two lines', async () => {
  const user = userEvent.setup();
  const ctx = renderExtras({
    form: { selectedOptions: [{ optionId: 10, quantity: 1, propertyId: 1 }, { optionId: 10, quantity: 1, propertyId: 2 }] },
  });
  const granjaCleaning = within(groupOf('La Granja')).getByRole('switch', { name: 'Ménage' });
  const lodgeCleaning = within(groupOf('Aventura Lodge')).getByRole('switch', { name: 'Ménage' });
  expect(granjaCleaning).toBeChecked();
  expect(lodgeCleaning).toBeChecked();

  await user.click(lodgeCleaning);
  expect(ctx.setOptionEnabled).toHaveBeenCalledWith(10, false, 2);
  await user.click(within(groupOf('La Granja')).getByRole('switch', { name: 'Linge de lit' }));
  expect(ctx.setOptionEnabled).toHaveBeenLastCalledWith(11, true, 1);
});

test('rule 15 — a line stored before the change, with no property, belongs to the lead\'s group', () => {
  renderExtras({ form: { selectedOptions: [{ optionId: 10, quantity: 1 }] } });
  expect(within(groupOf('La Granja')).getByRole('switch', { name: 'Ménage' })).toBeChecked();
  expect(within(groupOf('Aventura Lodge')).getByRole('switch', { name: 'Ménage' })).not.toBeChecked();
});

test('rule 17 — a « Comprise » default is locked ON and captioned « Inclus » in its own group only', () => {
  renderExtras({ form: { selectedOptions: [{ optionId: 11, quantity: 1, propertyId: 2 }, { optionId: 11, quantity: 1, propertyId: 1 }] } });
  const lodgeLinen = within(groupOf('Aventura Lodge')).getByRole('switch', { name: 'Linge de lit' });
  expect(lodgeLinen).toBeChecked();
  expect(lodgeLinen).toBeDisabled();
  expect(within(groupOf('Aventura Lodge')).getByText('Inclus')).toBeInTheDocument();
  const granjaLinen = within(groupOf('La Granja')).getByRole('switch', { name: 'Linge de lit' });
  expect(granjaLinen).toBeChecked();
  expect(granjaLinen).not.toBeDisabled();
  expect(within(groupOf('La Granja')).queryByText('Inclus')).toBeNull();
});

test('rule 13 — the « Séjour » group holds the mandatory forfait: switch locked ON, « Obligatoire », no « Offrir », no quantity, no price field', () => {
  renderExtras({ mandatoryOptionLines: [FORFAIT] });
  const forfait = screen.getByTestId('mandatory-option');
  expect(within(forfait).getByText('Forfait privatisation')).toBeInTheDocument();
  expect(within(forfait).getByText('Obligatoire')).toBeInTheDocument();
  expect(within(forfait).getByRole('switch')).toBeChecked();
  expect(within(forfait).getByRole('switch')).toBeDisabled();
  expect(within(forfait).queryByText('Offrir')).toBeNull();
  expect(within(forfait).queryByRole('spinbutton')).toBeNull();
  expect(within(forfait).queryByRole('textbox')).toBeNull();
  expect(screen.getByRole('heading', { name: 'Options du séjour' })).toBeInTheDocument();
});

test('rule 4 — no single/double bed inputs of the one-property linen card in a property card, even when a linen option is on (the per-property counters need the server\'s `beds`)', () => {
  renderExtras({
    firstEnabledBedLinenOptionId: 11,
    bedLinenOptionEnabled: true,
    form: { selectedOptions: [{ optionId: 11, quantity: 1, propertyId: 1 }] },
  });
  expect(within(groupOf('La Granja')).getByRole('switch', { name: 'Linge de lit' })).toBeChecked();
  expect(screen.queryByText('Configuration des lits')).toBeNull();
  expect(screen.queryByLabelText('Lits doubles')).toBeNull();
});

test('a fiche that is not composed keeps its single list of options, with no group heading', () => {
  renderExtras({ stayComposed: false, optionPropertyGroups: null });
  expect(screen.queryByTestId('option-property-card')).toBeNull();
  expect(screen.getByText('Petit-déjeuner')).toBeInTheDocument();
});

describe('rule 17 — a group\'s defaults are applied once, when it appears', () => {
  const GROUPS = [
    { propertyId: 1, defaults: [{ optionId: 10, quantity: 1, offered: false }] },
    { propertyId: 2, defaults: [{ optionId: 11, quantity: 1, offered: true }] },
  ];
  const mount = (props) => {
    let form = { selectedOptions: [] };
    const setForm = vi.fn((update) => { form = update(form); });
    const hook = renderHook((current) => useComposedOptionDefaults({
      composed: true, groups: GROUPS, mode: 'multi', leadId: 1, freezeFirstGroups: false, resetKey: 'new', setForm, ...current,
    }), { initialProps: props });
    return { hook, form: () => form };
  };

  test('each group puts its own defaults on its own property, « Comprise » is on its own line', () => {
    const view = mount({});
    expect(view.form().selectedOptions).toEqual([
      { optionId: 10, quantity: 1, totalPrice: 0, propertyId: 1, offered: false },
      { optionId: 11, quantity: 1, totalPrice: 0, propertyId: 2, offered: true },
    ]);
  });

  test('a re-render with the same groups applies nothing again; a group that returns after being removed starts afresh', () => {
    const view = mount({});
    const calls = () => view.form().selectedOptions.length;
    view.hook.rerender({});
    expect(calls()).toBe(2);

    act(() => view.hook.rerender({ groups: [GROUPS[0]] }));
    act(() => view.hook.rerender({ groups: GROUPS }));
    expect(view.form().selectedOptions.filter((so) => so.propertyId === 2)).toHaveLength(1);
  });

  test('the first groups of a stored fiche are read, never applied', () => {
    const view = mount({ freezeFirstGroups: true });
    expect(view.form().selectedOptions).toEqual([]);
    act(() => view.hook.rerender({ freezeFirstGroups: true, groups: [...GROUPS, { propertyId: 3, defaults: [{ optionId: 12, quantity: 1, offered: false }] }] }));
    expect(view.form().selectedOptions).toEqual([{ optionId: 12, quantity: 1, totalPrice: 0, propertyId: 3, offered: false }]);
  });

  const SAME_ARTICLE = [
    { propertyId: 1, defaults: [{ optionId: 10, quantity: 1, offered: true }] },
    { propertyId: 2, defaults: [{ optionId: 10, quantity: 1, offered: false }] },
  ];

  test('each group\'s default line carries its own « offered », the same article on both properties included', () => {
    const view = mount({ groups: SAME_ARTICLE });
    expect(view.form().selectedOptions.map((l) => [l.propertyId, l.optionId, l.offered])).toEqual([[1, 10, true], [2, 10, false]]);
  });

  test('a property ticked later brings its own defaults, and the lines already there are left as they are', () => {
    const view = mount({ groups: [SAME_ARTICLE[0]] });
    act(() => { view.hook.rerender({ groups: SAME_ARTICLE }); });
    expect(view.form().selectedOptions.map((l) => [l.propertyId, l.offered])).toEqual([[1, true], [2, false]]);
  });

  test('a privatization group offers nothing: its line is not offered', () => {
    const view = mount({ mode: 'privatization', groups: [{ propertyId: 1, defaults: [{ optionId: 10, quantity: 1, offered: false }] }] });
    expect(view.form().selectedOptions).toEqual([{ optionId: 10, quantity: 1, totalPrice: 0, propertyId: 1, offered: false }]);
  });
});
