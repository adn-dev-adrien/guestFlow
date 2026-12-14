import { request } from './http';

export const pricingApi = {
  addPricingRule: (propId, data) => request(`/properties/${propId}/pricing`, { method: 'POST', body: data }),
  updatePricingRule: (propId, ruleId, data) => request(`/properties/${propId}/pricing/${ruleId}`, { method: 'PUT', body: data }),
  deletePricingRule: (propId, ruleId) => request(`/properties/${propId}/pricing/${ruleId}`, { method: 'DELETE' }),
  applyPricingRulesToProperty: (sourcePropId, data) => request(`/properties/${sourcePropId}/pricing/apply-to`, { method: 'POST', body: data }),
  // specs/pricing/pricing-min-nights-per-range.md — calendar season painting: (re)assign a selected period to
  // a season (existing/new) with a minimum-nights; the server carves/splits the covering season(s).
  assignPricingDateRange: (propId, data) => request(`/properties/${propId}/pricing/assign-dates`, { method: 'POST', body: data }),
  previewProgressivePricing: (propId, data) => request(`/properties/${propId}/pricing/progressive-preview`, { method: 'POST', body: data, readOnly: true }),
  // specs/platforms/platform-price-from-commission.md — « prix plateformes » grid (seasons × platforms gross-up).
  getPlatformPrices: (propId) => request(`/properties/${propId}/platform-prices`),
  // Tariff recipes (specs/pricing/tariff-recipes.md §3.5)
  getTariffRecipes: () => request('/tariff-recipes'),
  getTariffRecipe: (recipeId) => request(`/tariff-recipes/${recipeId}`),
  previewTariffRecipe: (propId, recipeId) => request(`/properties/${propId}/tariff-recipe/preview?recipeId=${encodeURIComponent(recipeId)}`),
  applyTariffRecipe: (propId, recipeId) => request(`/properties/${propId}/tariff-recipe/apply`, { method: 'POST', body: { recipeId } }),
  detachTariffRecipe: (propId) => request(`/properties/${propId}/tariff-recipe/detach`, { method: 'POST' }),
  getTariffRecipeRuns: () => request('/tariff-recipes/runs'),
  dismissTariffRecipeRun: (runId) => request(`/tariff-recipes/runs/${runId}/dismiss`, { method: 'POST' }),
  // Journal des changements tarifaires (specs/pricing/tariff-change-journal.md §4.3)
  getTariffChangeJournal: (propId) => request(`/tariff-recipes/journal${propId ? `?propertyId=${propId}` : ''}`),
  addTariffChangeEvent: (payload) => request('/tariff-recipes/journal', { method: 'POST', body: payload }),
  deleteTariffChangeEvent: (eventId) => request(`/tariff-recipes/journal/${eventId}`, { method: 'DELETE' }),
  // domain-privatization (specs/reservations/domain-privatization.md §4.3): the live preview of the composition (feeds the sleeping
  // counter) and the server's proposed placement. Both write nothing.
  // The quote reads the composition under `stayComposition`, like the fiche's own body; the placement endpoint takes it flat.
  previewPrivatizationQuote: ({ mode, byHand, properties, extraBeds, ...fiche }, options = {}) => request('/privatizations/quote', { method: 'POST', body: { ...fiche, stayComposition: { mode, byHand, properties, extraBeds } }, readOnly: true, ...options }),
  proposePrivatizationPlacement: (body) => request('/privatizations/placement', { method: 'POST', body, readOnly: true }),
};
