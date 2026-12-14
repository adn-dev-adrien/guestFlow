import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';

import TariffRecipeCard from '../TariffRecipeCard';
import { pricingApi } from '../../../services/pricingApi';

// specs/pricing/tariff-recipes.md §3.2 rules 7-8 — the card shows the active recipe + applied version,
// warns when the file moved on, previews the diff BEFORE writing, and offers a detach when the
// recipe vanished.

vi.mock('../../../services/pricingApi', () => ({
  __esModule: true, pricingApi: {
    getTariffRecipes: vi.fn(),
    getTariffRecipe: vi.fn().mockResolvedValue({ recipe: null }),
    previewTariffRecipe: vi.fn(),
    applyTariffRecipe: vi.fn().mockResolvedValue({ applied: true }),
    detachTariffRecipe: vi.fn().mockResolvedValue({ ok: true }),
  },
}));

const RECIPES = {
  recipes: [
    { id: 'aventura-lodge-2026', label: 'Aventura Lodge 2026', version: '1.0.0', source: 'bundled', overridesBundled: false, usedByProperties: [] },
  ],
};

const PREVIEW = {
  recipe: { id: 'aventura-lodge-2026', version: '1.0.0', label: 'Aventura Lodge 2026' },
  horizon: { fromYear: 2026, toYear: 2027 },
  seasons: [
    { seasonKey: 'low', label: 'Basse saison', action: 'create', fieldChanges: [], rangesAdded: [{ startDate: '2026-01-01', endDate: '2026-04-03' }], rangesRemoved: [] },
    { seasonKey: 'old', label: 'Ancienne saison', action: 'remove', fieldChanges: [], rangesAdded: [], rangesRemoved: [{ startDate: '2026-06-01', endDate: '2026-06-30' }] },
    { seasonKey: 'mid', label: 'Moyenne saison', action: 'unchanged', fieldChanges: [], rangesAdded: [], rangesRemoved: [] },
  ],
  closures: { added: [{ label: 'Fermeture hivernale', startDate: '2026-10-15', endDate: '2027-03-31' }], kept: [] },
  warnings: [],
  blocking: false,
};

beforeEach(() => {
  vi.clearAllMocks();
  pricingApi.getTariffRecipe.mockResolvedValue({ recipe: null });
});

test('the particularities panel states the recipe deal in plain French', async () => {
  pricingApi.getTariffRecipes.mockResolvedValue(RECIPES);
  pricingApi.getTariffRecipe.mockResolvedValue({
    recipe: {
      id: 'aventura-lodge-2026', horizonYears: 2,
      lengthOfStayDiscounts: [{ nights: 2, discountPct: 24 }, { nights: 7, discountPct: 45 }],
      extraGuest: { appliesAbove: 2, unit: 'per_night', followsDiscount: true },
      seasons: [{ label: 'Basse saison', pricePerNight: 179, netTargetPerNight: 160, extraGuestPrice: 27, minNights: 1, maxNights: 7, changeover: null }],
      calendar: { modifiers: [{ type: 'public_holiday_bridge', amount: 1, minNights: 'block' }] },
      closures: [{ label: 'Fermeture hivernale', from: '10-15', to: '03-31' }],
    },
    labels: { lengthOfStayDiscounts: '2 nuits −24 % · 7 nuits −45 %' },
  });
  render(
    <TariffRecipeCard
      propertyId={1} activeRecipeId="aventura-lodge-2026" appliedVersion="1.0.0"
      rateInclusions={[
        { optionId: 1, title: 'Ménage', unitPrice: 30, offered: 1, freeUnits: 0 },
        { optionId: 2, title: 'Petit déjeuner', unitPrice: 10, offered: 0, freeUnits: 2 },
      ]}
    />
  );
  // The degressive extra-guest rule and the direct-only free breakfasts both surface here.
  expect(await screen.findByText(/soumise à la même dégressivité/)).toBeInTheDocument();
  expect(screen.getByText(/les 2 premiers offerts/)).toBeInTheDocument();
  // Lodgify is the channel most direct bookings actually carry — the panel must say so, or the
  // operator reads « direct » as « created by hand in GuestFlow » and thinks the pack never fires.
  expect(screen.getByText(/réservations directes et Lodgify uniquement/)).toBeInTheDocument();
  expect(screen.getByText(/2 nuits −24 %/)).toBeInTheDocument();
  expect(screen.getByText(/de 1 à 7 nuits/)).toBeInTheDocument();
  expect(screen.getByText(/minimum de séjour égal à la longueur du pont/)).toBeInTheDocument();
  expect(screen.getByText(/Fermeture hivernale : 15\/10 → 31\/03/)).toBeInTheDocument();
});

test('shows the applied version and the recipe select', async () => {
  pricingApi.getTariffRecipes.mockResolvedValue(RECIPES);
  render(<TariffRecipeCard propertyId={1} activeRecipeId="aventura-lodge-2026" appliedVersion="1.0.0" />);
  expect(await screen.findByText('Appliquer la recette…')).toBeInTheDocument();
  expect(screen.getByText('v1.0.0 appliquée')).toBeInTheDocument();
});

test('warns when the recipe file has a newer version than the applied one', async () => {
  pricingApi.getTariffRecipes.mockResolvedValue({
    recipes: [{ ...RECIPES.recipes[0], version: '1.1.0' }],
  });
  render(<TariffRecipeCard propertyId={1} activeRecipeId="aventura-lodge-2026" appliedVersion="1.0.0" />);
  expect(await screen.findByText(/Version 1.1.0 disponible/)).toBeInTheDocument();
});

test('preview lists created / removed seasons and closures, and applies only on confirm', async () => {
  pricingApi.getTariffRecipes.mockResolvedValue(RECIPES);
  pricingApi.previewTariffRecipe.mockResolvedValue(PREVIEW);
  const onApplied = vi.fn();
  render(<TariffRecipeCard propertyId={1} activeRecipeId="aventura-lodge-2026" appliedVersion="1.0.0" onApplied={onApplied} />);
  await waitFor(() => expect(pricingApi.getTariffRecipes).toHaveBeenCalled());

  // The answers arrive after the calls: wait for what they render, not for the calls alone.
  fireEvent.click(await screen.findByText('Appliquer la recette…'));
  await waitFor(() => expect(pricingApi.previewTariffRecipe).toHaveBeenCalledWith(1, 'aventura-lodge-2026'));
  expect(await screen.findByText('Aperçu des modifications')).toBeInTheDocument();
  expect(screen.getByText('sera créée')).toBeInTheDocument();
  expect(screen.getByText('sera supprimée')).toBeInTheDocument();
  expect(screen.queryByText('inchangée')).not.toBeInTheDocument(); // unchanged rows are hidden
  expect(screen.getByText(/Fermeture hivernale/)).toBeInTheDocument();
  // Nothing written yet.
  expect(pricingApi.applyTariffRecipe).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Appliquer' }));
  await waitFor(() => expect(pricingApi.applyTariffRecipe).toHaveBeenCalledWith(1, 'aventura-lodge-2026'));
  await waitFor(() => expect(onApplied).toHaveBeenCalled());
});

test('a blocking preview shows the warning and disables Appliquer', async () => {
  pricingApi.getTariffRecipes.mockResolvedValue(RECIPES);
  pricingApi.previewTariffRecipe.mockResolvedValue({
    ...PREVIEW, blocking: true, warnings: ['La plage 2026-06-01 → 2026-06-30 chevauche la saison manuelle « Peinte ».'],
  });
  render(<TariffRecipeCard propertyId={1} activeRecipeId="aventura-lodge-2026" appliedVersion="1.0.0" />);
  fireEvent.click(await screen.findByText('Appliquer la recette…'));
  await waitFor(() => expect(screen.getByText(/chevauche la saison manuelle/)).toBeInTheDocument());
  expect(screen.getByRole('button', { name: 'Appliquer' })).toBeDisabled();
});

test('a vanished recipe offers a detach', async () => {
  pricingApi.getTariffRecipes.mockResolvedValue({ recipes: [] });
  const onApplied = vi.fn();
  render(<TariffRecipeCard propertyId={1} activeRecipeId="gone-recipe" appliedVersion="1.0.0" onApplied={onApplied} />);
  await waitFor(() => expect(screen.getByText(/Recette introuvable/)).toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: 'Détacher' }));
  await waitFor(() => expect(pricingApi.detachTariffRecipe).toHaveBeenCalledWith(1));
  await waitFor(() => expect(onApplied).toHaveBeenCalled());
});

// specs/pricing/tariff-events-and-extra-guest-tiers.md §3.1 + §3.3 — the tiered supplement and the
// recurring events, both stated in the particularities panel.

const TIERED_RECIPE = {
  id: 'aventura-lodge-2026', horizonYears: 2,
  lengthOfStayDiscounts: [{ nights: 2, discountPct: 24 }],
  extraGuest: {
    appliesAbove: 2,
    unit: 'per_night',
    perNightTiers: [{ fromNight: 1, price: 15 }, { fromNight: 2, price: 8 }],
  },
  seasons: [
    { key: 'low', label: 'Basse saison', pricePerNight: 179, minNights: 1, maxNights: 7, changeover: null },
    { key: 'high', label: 'Haute saison', pricePerNight: 247, minNights: 1, maxNights: 7, changeover: null },
  ],
  calendar: {
    modifiers: [],
    events: [{
      key: 'ardechoise', label: "L'Ardéchoise", season: 'high', minNights: 1,
      sourceUrl: 'https://www.ardechoise.com/',
      dates: { 2026: { from: '2026-06-08', to: '2026-06-13' } },
    }],
  },
  closures: [],
};

test('the tier table is stated instead of a single price, and the discount curve is not claimed', async () => {
  pricingApi.getTariffRecipes.mockResolvedValue(RECIPES);
  pricingApi.getTariffRecipe.mockResolvedValue({ recipe: TIERED_RECIPE, missingEvents: [] });
  render(<TariffRecipeCard propertyId={1} activeRecipeId="aventura-lodge-2026" appliedVersion="1.1.0" />);
  expect(await screen.findByText(/15 € la 1ʳᵉ nuit, puis 8 €\/nuit/)).toBeInTheDocument();
  // The tiers ARE the degressivity — claiming the night curve on top would describe a halving.
  expect(screen.queryByText(/soumise à la même dégressivité/)).not.toBeInTheDocument();
});

test('the event lists its known dates with a link to the source', async () => {
  pricingApi.getTariffRecipes.mockResolvedValue(RECIPES);
  pricingApi.getTariffRecipe.mockResolvedValue({ recipe: TIERED_RECIPE, missingEvents: [] });
  render(<TariffRecipeCard propertyId={1} activeRecipeId="aventura-lodge-2026" appliedVersion="1.1.0" />);
  expect(await screen.findByText(/8 juin 2026→13 juin 2026/)).toBeInTheDocument();
  expect(screen.getByText(/haute saison, 1 nuit minimum/)).toBeInTheDocument();
  expect(screen.getAllByRole('link', { name: '(voir le site)' })[0])
    .toHaveAttribute('href', 'https://www.ardechoise.com/');
});

test('a year with unknown dates is flagged, not hidden', async () => {
  pricingApi.getTariffRecipes.mockResolvedValue(RECIPES);
  pricingApi.getTariffRecipe.mockResolvedValue({
    recipe: TIERED_RECIPE,
    missingEvents: [{ key: 'ardechoise', label: "L'Ardéchoise", year: 2027, sourceUrl: 'https://www.ardechoise.com/' }],
  });
  render(<TariffRecipeCard propertyId={1} activeRecipeId="aventura-lodge-2026" appliedVersion="1.1.0" />);
  expect(await screen.findByText(/dates 2027 pas encore connues/)).toBeInTheDocument();
});
