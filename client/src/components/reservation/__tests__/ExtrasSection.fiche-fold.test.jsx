// specs/reservations/reservation-fiche-declutter.md §3.1 rules 1-9 — a stored reservation shows the lines it takes and ONE button for the rest.
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { ReservationFormProvider } from '../ReservationFormContext';
import ExtrasSection from '../ExtrasSection';
import { makeMockContext } from './mockReservationForm';

vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));

const MENAGE = { id: 1, title: 'Ménage', price: 80, priceType: 'per_stay' };
const PETIT_DEJ = { id: 2, title: 'Petit déjeuner', price: 12, priceType: 'per_stay', alwaysVisible: 1, category: 'Restauration' };
const CHAMPAGNE = { id: 10, title: 'Champagne 75cl', price: 40, priceType: 'per_stay', category: 'Boissons' };
const JUS = { id: 11, title: 'Jus de pomme 1L', price: 5, priceType: 'per_stay', category: 'Boissons' };
const HIDDEN = { id: 12, title: 'Option interne', price: 5, priceType: 'per_stay', displayToClient: 0 };
const GROUPS = {
  ungrouped: [MENAGE],
  groups: [{ category: 'Boissons', options: [CHAMPAGNE, JUS] }, { category: 'Restauration', options: [PETIT_DEJ] }],
};
const VELO = { id: 20, name: 'Vélo', price: 5, priceType: 'per_stay', available: 3 };
const TAKEN = (id, extra = {}) => ({ optionId: id, quantity: 1, ...extra });

const build = (overrides = {}) => makeMockContext({
  reservationId: 7,
  propertyOptions: [MENAGE, CHAMPAGNE, JUS, PETIT_DEJ, HIDDEN],
  propertyOptionGroups: GROUPS,
  displayableResources: [],
  setOptionInComplement: vi.fn(),
  setResourceInComplement: vi.fn(),
  setAutoOptionInComplement: vi.fn(),
  ...overrides,
  form: { selectedOptions: [], customOptions: [], selectedResources: [], ...(overrides.form || {}) },
});
const ui = (ctx) => <ReservationFormProvider value={ctx}><ExtrasSection /></ReservationFormProvider>;
const renderExtras = (overrides) => { const ctx = build(overrides); return { ctx, ...render(ui(ctx)) }; };

test('nothing taken — one button « Voir les 4 options », the dormant and internal options not counted', () => {
  renderExtras();
  expect(screen.getByRole('button', { name: 'Voir les 4 options' })).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByText('Ménage')).not.toBeInTheDocument();
  expect(screen.queryByText('Option interne')).not.toBeInTheDocument();
  expect(screen.queryByText('Options personnalisées')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Ajouter une ligne' })).toBeInTheDocument();
});

test('a taken option stays in view, the rest sits behind « Voir les 3 autres », « Réduire » folds it back', async () => {
  const user = userEvent.setup();
  renderExtras({ form: { selectedOptions: [TAKEN(10)] } });
  expect(screen.getByText('Champagne 75cl')).toBeInTheDocument();
  expect(screen.queryByText('Jus de pomme 1L')).not.toBeInTheDocument();
  expect(screen.queryByText('Petit déjeuner')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Voir les 3 autres' }));
  for (const title of ['Ménage', 'Champagne 75cl', 'Jus de pomme 1L', 'Petit déjeuner']) expect(screen.getByText(title)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Réduire' })).toHaveAttribute('aria-expanded', 'true');
  expect(screen.queryByRole('button', { name: /Catégorie/ })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Réduire' }));
  expect(screen.queryByText('Jus de pomme 1L')).not.toBeInTheDocument();
});

test('singular wording when one line is left', () => {
  renderExtras({ propertyOptions: [MENAGE, CHAMPAGNE], propertyOptionGroups: { ungrouped: [MENAGE], groups: [{ category: 'Boissons', options: [CHAMPAGNE] }] }, form: { selectedOptions: [TAKEN(1)] } });
  expect(screen.getByRole('button', { name: 'Voir l’autre' })).toBeInTheDocument();
});

test('included, forced and mandatory options are never folded', () => {
  renderExtras({ lockedIncludedOptionIds: new Set([1]), bedLinenForcedOptionIds: new Set([10]) });
  expect(screen.getByText('Ménage')).toBeInTheDocument();
  expect(screen.getByText('Champagne 75cl')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Voir les 2 autres' })).toBeInTheDocument();
});

test('a line the quote bills is never folded', () => {
  renderExtras({ pricingQuote: { optionLines: [{ optionId: 11, totalPrice: 5 }] } });
  expect(screen.getByText('Jus de pomme 1L')).toBeInTheDocument();
});

test('switching a row while unfolded keeps the same node and its focus', async () => {
  const user = userEvent.setup();
  const ctx = build({ form: { selectedOptions: [TAKEN(10)] } });
  const { rerender } = render(ui(ctx));
  await user.click(screen.getByRole('button', { name: 'Voir les 3 autres' }));
  const row = screen.getByRole('switch', { name: /Jus de pomme/ });
  row.focus();
  rerender(ui({ ...ctx, form: { ...ctx.form, selectedOptions: [TAKEN(10), TAKEN(11)] } }));
  const after = screen.getByRole('switch', { name: /Jus de pomme/ });
  expect(after).toBe(row);
  expect(after).toHaveFocus();
  expect(after).toBeChecked();
});

test('an option switched on stays in view while folded, and leaves when switched off', () => {
  const ctx = build({ form: { selectedOptions: [TAKEN(10)] } });
  const { rerender } = render(ui(ctx));
  rerender(ui({ ...ctx, form: { ...ctx.form, selectedOptions: [TAKEN(10), TAKEN(11)] } }));
  expect(screen.getByText('Jus de pomme 1L')).toBeInTheDocument();
  rerender(ui({ ...ctx, form: { ...ctx.form, selectedOptions: [TAKEN(10)] } }));
  expect(screen.queryByText('Jus de pomme 1L')).not.toBeInTheDocument();
});

test('resources fold with the options: a taken, read-only or conflicting one stays, the rest counts in the button', async () => {
  const user = userEvent.setup();
  const frozen = { id: 21, name: 'Draps', price: 5, priceType: 'per_stay', available: 0, readOnly: true };
  const clash = { id: 22, name: 'Barbecue', price: 5, priceType: 'per_stay', available: 0 };
  renderExtras({
    displayableResources: [VELO, frozen, clash],
    form: { selectedResources: [{ resourceId: 22, quantity: 1 }], selectedOptions: [TAKEN(10)] },
  });
  expect(screen.queryByText('Vélo')).not.toBeInTheDocument();
  expect(screen.getByText('Draps')).toBeInTheDocument();
  expect(screen.getByText('Barbecue')).toBeInTheDocument();
  expect(screen.getByText('Ressource non dispo sur ces dates')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Voir les 4 autres' }));
  expect(screen.getByText('Vélo')).toBeInTheDocument();
});

test('custom lines are never folded and bring their title back', () => {
  renderExtras({ form: { customOptions: [{ customKey: 'a', description: 'Bois', amount: 10 }] } });
  expect(screen.getByText('Options personnalisées')).toBeInTheDocument();
  expect(screen.getByDisplayValue('Bois')).toBeInTheDocument();
});

test.each([
  ['a reservation being created', { reservationId: null }],
  ['a stored quote', { isDevisMode: true }],
])('%s shows its options as before, category folds included', (_label, overrides) => {
  renderExtras(overrides);
  expect(screen.getByText('Ménage')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Catégorie Boissons/ })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /^Voir les \d+ options$/ })).not.toBeInTheDocument();
  expect(screen.getByText('Aucune option personnalisée.')).toBeInTheDocument();
});

describe('composed stay', () => {
  const GRANJA = { propertyId: 1, name: 'La Granja', persons: 6, defaults: [], beds: null, catalogue: { options: [MENAGE, CHAMPAGNE], optionGroups: null } };
  const LODGE = { propertyId: 2, name: 'Aventura Lodge', persons: 4, defaults: [], beds: null, catalogue: { options: [JUS], optionGroups: null } };
  const STAY = { options: [], optionGroups: null, defaultOptionIds: [], includedOptionIds: [], persons: 10 };

  test('each property card folds on its own', async () => {
    const user = userEvent.setup();
    renderExtras({
      stayComposed: true, composedLeadId: 1, optionPropertyGroups: [GRANJA, LODGE], composedStayCatalogue: STAY, mandatoryOptionLines: [], propertyMandatoryLines: [], setPropertyBeds: vi.fn(),
      form: { selectedOptions: [TAKEN(1, { propertyId: 1 })] },
    });
    const [granja, lodge] = screen.getAllByTestId('option-property-card');
    expect(within(granja).getByText('Ménage')).toBeInTheDocument();
    expect(within(granja).queryByText('Champagne 75cl')).not.toBeInTheDocument();
    await user.click(within(granja).getByRole('button', { name: 'Voir l’autre' }));
    expect(within(granja).getByText('Champagne 75cl')).toBeInTheDocument();
    expect(within(lodge).queryByText('Jus de pomme 1L')).not.toBeInTheDocument();
    expect(within(lodge).getByRole('button', { name: 'Voir l’option' })).toHaveAttribute('aria-expanded', 'false');
  });
});

test('an insurance still active although its line was removed is never folded', () => {
  const insurance = { id: 30, title: 'Assurance annulation', price: 0, priceType: 'per_stay', isCancellationInsurance: 1 };
  const catalogue = { propertyOptions: [MENAGE, insurance], propertyOptionGroups: { ungrouped: [MENAGE, insurance], groups: [] }, setPluginBlock: vi.fn() };
  const { unmount } = renderExtras({ ...catalogue, pluginBlocks: { neat: { status: 'line_removed_active' } } });
  expect(screen.getByText('Assurance annulation')).toBeInTheDocument();
  expect(screen.queryByText('Ménage')).not.toBeInTheDocument();
  unmount();
  renderExtras({ ...catalogue, pluginBlocks: { neat: null, meetch: null } });
  expect(screen.queryByText('Assurance annulation')).not.toBeInTheDocument();
});
