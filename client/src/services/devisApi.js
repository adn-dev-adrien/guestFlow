import { request, reach } from './http';

export const devisApi = {
  getDevis: (params) => {
    const qs = new URLSearchParams(params || {}).toString();
    return request(`/devis${qs ? `?${qs}` : ''}`);
  },
  getDevisById: (id) => request(`/devis/${id}`),
  createDevis: (data) => request('/devis', { method: 'POST', body: data }),
  updateDevis: (id, data) => request(`/devis/${id}`, { method: 'PUT', body: data }),
  // specs/design-system/ui-review-2026-10-19-operations.md rule 20 — what « prolonger » would change, then do it.
  getDevisExtension: (id) => request(`/devis/${id}/extension`),
  extendDevis: (id) => request(`/devis/${id}/extend`, { method: 'POST' }),
  deleteDevis: (id) => request(`/devis/${id}`, { method: 'DELETE' }),
  convertDevisToReservation: (id, options = {}) => request(`/devis/${id}/convert-to-reservation`, {
    method: 'POST',
    ...(options.forceCapacity ? { body: { forceCapacity: true } } : {}),
  }),
  createDevisFromReservation: (reservationId) => request(`/devis/from-reservation/${reservationId}`, { method: 'POST' }),
  // Fetch the devis PDF as a blob. Uses credentials so the session cookie is sent — required because
  // VITE_API_URL can be absolute (cross-origin in dev), where a default fetch would omit the cookie.
  getDevisPdfBlob: async (id) => {
    const res = await reach(`/devis/${id}/pdf`);
    if (!res.ok) throw new Error('Impossible de générer le PDF.');
    return res.blob();
  },
};
