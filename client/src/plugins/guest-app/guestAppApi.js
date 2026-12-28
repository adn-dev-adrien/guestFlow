// The guest-app plugin's own admin endpoints (`/api/guest-app/**`, specs/guest-app/guest-app.md §4.3), kept in the plugin and
// reached through the core's generic `api.pluginRequest` (same session, errors and data-changed event).
import { api } from '../sdk';

const call = (path, options) => api.pluginRequest(`/guest-app${path}`, options);

const guestAppApi = {
  // Rules 1, 9bis — the stay's « Mon séjour » link, shown by the arrival SAS and the fiche, created by the server on
  // first need; regenerating kills the old link and its sessions.
  getStayLink: (id) => call(`/reservations/${id}/stay-link`),
  regenerateStayLink: (id) => call(`/reservations/${id}/stay-link/regenerate`, { method: 'POST' }),
  // specs/guest-app/guest-app-link-email.md rule 3 — « Envoyer par e-mail » of the stay's QR, under the reservations' own path: `{ email }`.
  sendStayLink: (id) => api.pluginRequest(`/reservations/${id}/stay-link/send`, { method: 'POST' }),
  // specs/guest-app/guest-app-bath-session-access.md rule 4 — the « Mon bain » link of an outside booking, under the bookings' own path.
  getBathLink: (bookingId) => api.pluginRequest(`/resource-bookings/${bookingId}/guest-link`),
  regenerateBathLink: (bookingId) => api.pluginRequest(`/resource-bookings/${bookingId}/guest-link`, { method: 'POST', body: { regenerate: true } }),
  sendBathLink: (bookingId) => api.pluginRequest(`/resource-bookings/${bookingId}/guest-link/send`, { method: 'POST' }),
  // specs/guest-app/guest-app-party-and-beds.md rule 30 — the stay's validated bed plan, read-only: `{ beds: { lines, message, validatedAt, stale } | null }`.
  getBeds: (id) => call(`/reservations/${id}/beds`),
  // Section D rule 38 — the link between a stay and the reservation of its overflow lodging: `{ link: { kind: 'overflow' | 'main', reservationId, reservationNumber, name } | null }`.
  getOverflowLink: (id) => call(`/reservations/${id}/overflow-link`),
  // Rules 22, 37bis — the sell switch, the article's presentation and its stock, saved apart from the core's row.
  getItem: (kind, id) => call(`/items/${kind}/${id}`),
  saveItem: (kind, id, patch) => call(`/items/${kind}/${id}`, { method: 'PUT', body: patch }),
  // Rule 37quater — the tracked articles' stock, for the fiche's non-blocking « Stock : épuisé ».
  getStock: () => call('/stock'),
  // Rule 58 — the app settings through the plugin's own route, the only one that writes the guest host: it refuses
  // GuestFlow's own address.
  getSettings: () => call('/studio/settings'),
  saveSettings: (patch) => call('/studio/settings', { method: 'PUT', body: patch }),
  // The studio's photo library, reused by the editors' « Photo » field.
  getMedia: () => call('/studio/media'),
  uploadMedia: (file, { altFr = '', altEn = '' } = {}) => {
    const body = new FormData();
    body.append('file', file);
    body.append('altFr', altFr);
    body.append('altEn', altEn);
    return call('/studio/media', { method: 'POST', body });
  },
  // Rule 44bis — the home's card: `{ alerts }`, the orders that pushed in the last 24 hours.
  getRecentOrders: () => call('/orders/recent'),
  // Rules 41bis, 43, 45 — « Commandes clients », « Marquer livrée / retirée », the planning cards.
  // specs/guest-app/guest-app-ev-charging.md rules 4, 13c-13d — who the garage socket bills, and the move of the payer (`expectedPayerId`: the payer on screen, null for the owner).
  getEvCharging: () => call('/ev-charging'),
  setEvPayer: (reservationId, { fromSession = false, expectedPayerId }) => call('/ev-charging/payer', { method: 'PUT', body: { reservationId, fromSession, expectedPayerId } }),
  getOrders: (status = 'todo') => call(`/orders?status=${encodeURIComponent(status)}`),
  // Rule 87 — an unpaid order of the arrival SAS changed: `{ lines, removeSessions, removeMornings, removeOrder }`.
  amendOrder: (id, body) => call(`/orders/${id}/amend`, { method: 'POST', body }),
  // specs/sas/arrival-sas-rework.md rule 11 — the operator cancels any standing order; a card one without refund.
  cancelOrder: (id) => call(`/orders/${id}/cancel`, { method: 'POST' }),
  markDelivered: (id) => call(`/orders/${id}/delivered`, { method: 'POST' }),
  // specs/guest-app/guest-app-arrival-signal.md rule 15 — « Arrivé à 16 h 42 (signalé par le client) » on the fiches (`{ signal }`), and the planning's chips (`{ signals }`).
  getArrivalSignal: (kind, id) => call(`/${kind === 'booking' ? 'resource-bookings' : 'reservations'}/${id}/arrival-signal`),
  getPendingArrivalSignals: () => call('/arrival-signals/pending'),
  getOrderCards: (from, to, propertyId) => call(`/planning/order-cards?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}${propertyId ? `&propertyId=${propertyId}` : ''}`),
};

export default guestAppApi;
