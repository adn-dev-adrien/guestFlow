import { request } from './http';

export const catalogueApi = {
  getProperties: () => request('/properties'),
  savePropertyOrder: (ids) => request('/properties/order', { method: 'PUT', body: { ids } }),
  getProperty: (id, view) => request(`/properties/${id}${view ? `?view=${view}` : ''}`),
  getPlatformColors: () => request('/properties/platform-colors'),
  getPropertyLimits: () => request('/properties/limits'),
  getArticleLabels: (name) => request(`/properties/article-labels?name=${encodeURIComponent(name || '')}`),
  createProperty: (formData) => request('/properties', { method: 'POST', body: formData }),
  updateProperty: (id, formData) => request(`/properties/${id}`, { method: 'PUT', body: formData }),
  deleteProperty: (id) => request(`/properties/${id}`, { method: 'DELETE' }),
  // specs/platforms/platforms-and-ical-rework.md — merged per-property platform list (built-ins ∪ DB + this
  // property's iCal-source config + global colour) and the global per-platform colour setter.
  getPropertyPlatforms: (propId) => request(`/properties/${propId}/platforms`),
  createPropertyIcalSource: (propId, data) => request(`/properties/${propId}/ical-sources`, { method: 'POST', body: data }),
  updatePropertyIcalSource: (propId, sourceId, data) => request(`/properties/${propId}/ical-sources/${sourceId}`, { method: 'PUT', body: data }),
  deletePropertyIcalSource: (propId, sourceId) => request(`/properties/${propId}/ical-sources/${sourceId}`, { method: 'DELETE' }),
  syncPropertyIcalSource: (propId, sourceId) => request(`/properties/${propId}/ical-sources/${sourceId}/sync`, { method: 'POST' }),
  syncAllPropertyIcalSources: (propId) => request(`/properties/${propId}/ical-sources/sync-all`, { method: 'POST' }),
  uploadDocument: (propId, formData) => request(`/properties/${propId}/documents`, { method: 'POST', body: formData }),
  deleteDocument: (propId, docId) => request(`/properties/${propId}/documents/${docId}`, { method: 'DELETE' }),
  // Per-property option DEFAULTS (specs/linen/weekly-bed-linen-tracking.md §3.7,
  // specs/reservations/reservation-option-immutability.md). `getPropertyOptionDefaults` feeds the reservation form
  // (forced-option detection when CREATING a reservation) and the read-only mirror on the Options
  // page. The defaults are edited from the Options page (the per-property grid on an option); the
  // former PropertyDetail "Options incluses" card was removed, so no per-property write endpoint is
  // exposed here anymore.
  getPropertyOptionDefaults: (propId) => request(`/properties/${propId}/option-defaults`),
  // specs/reservations/multi-property-stays.md rules 25-26 — the strictest minimum stay of the given properties on an arrival date, from the server.
  getMinNights: (arrival, propertyIds) => request(`/properties/min-nights?arrival=${encodeURIComponent(arrival)}&propertyIds=${(propertyIds || []).join(',')}`),
  // specs/options/welcome-pack-auto-options.md §4.3 — the option lines a brand-new own-channel reservation
  // may apply as-is. The server decides eligibility and quantities; `params` is the form's context
  // (platform, dates, check-in/out, guests).
  getWelcomePack: (propId, params = {}) => request(`/properties/${propId}/welcome-pack?${new URLSearchParams(
    Object.entries(params).filter(([, v]) => v != null && v !== '').map(([k, v]) => [k, String(v)])
  ).toString()}`),
  getOptionPropertyDefaults: (optionId) => request(`/options/${optionId}/property-defaults`),
  getOptions: () => request('/options'),
  // The options catalogue page: without the early / late options edited on each property (rule 15).
  // specs/options/options-resources-ux.md — the catalogue shaped by the server, one option for the editor, restore.
  getOptionsCatalogueView: (propertyId) => request(`/options/catalogue-view${propertyId ? `?propertyId=${propertyId}` : ''}`),
  getOption: (id) => request(`/options/${id}`),
  restoreOption: (id) => request(`/options/${id}/restore`, { method: 'POST' }),
  getResourcesCatalogueView: () => request('/resources/catalogue-view'),
  getResource: (id) => request(`/resources/${id}`),
  createOption: (data) => request('/options', { method: 'POST', body: data }),
  updateOption: (id, data) => request(`/options/${id}`, { method: 'PUT', body: data }),
  deleteOption: (id) => request(`/options/${id}`, { method: 'DELETE' }),
  getResources: (propertyId) => request(`/resources${propertyId ? `?propertyId=${propertyId}` : ''}`),
  getResourcesAvailability: (params) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/resources/availability${qs ? `?${qs}` : ''}`);
  },
  getBabyBedAvailability: (params) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/resources/baby-bed-availability${qs ? `?${qs}` : ''}`);
  },
  createResource: (data) => request('/resources', { method: 'POST', body: data }),
  updateResource: (id, data) => request(`/resources/${id}`, { method: 'PUT', body: data }),
  getResourceDeleteImpact: (id) => request(`/resources/${id}/delete-impact`),
  deleteResource: (id, options = {}) => {
    const suffix = options.force ? '?force=true' : '';
    return request(`/resources/${id}${suffix}`, { method: 'DELETE' });
  },
  // `propertyId`: a hosted guest pays the stay's property price for the equipment (specs/linen/bathrobe-stay-option.md rule 2).
  getResourceEquipmentPrice: (id, count, propertyId) => request(`/resources/${id}/equipment-price?count=${count}${propertyId != null ? `&propertyId=${propertyId}` : ''}`),
  // specs/resources/hourly-weekend-window.md rules 11-12 — the sentence and the refusal of a weekend window, written by the server as the editor is typed in.
  describeResourceWeekendWindow: (body) => request('/resources/weekend-window', { method: 'POST', body, readOnly: true }),
  getPropertyArrivalFacts: (id) => request(`/properties/${id}/arrival-facts`),
  savePropertyArrivalFacts: (id, body) => request(`/properties/${id}/arrival-facts`, { method: 'PUT', body }),
};
