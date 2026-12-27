import { request } from './http';

export const clientsApi = {
  getClients: (q) => request(`/clients${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  getClientPicker: (date) => request(`/clients/picker${date ? `?date=${encodeURIComponent(date)}` : ''}`),
  // specs/clients/clients-upcoming-past-directory.md §4.3 — the Clients page read: the three views with their
  // groups (stay, `whenLabel`, `stayCount` per row), counts, `elsewhere` and `orphanCount`.
  getClientsDirectory: ({ q, view, sort, dir } = {}) => {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (view) params.set('view', view);
    if (sort) params.set('sort', sort);
    if (dir) params.set('dir', dir);
    const suffix = params.toString() ? `?${params.toString()}` : '';
    return request(`/clients/directory${suffix}`);
  },
  getClient: (id) => request(`/clients/${id}`),
  // specs/resources/outside-booking-client-record.md rule 18 — `{ entries }` newest first, rows built by the server.
  getClientHistory: (id) => request(`/clients/${id}/history`),
  // specs/clients/clients.md rule 12 — the existing client a record being typed would duplicate ({ client: null } if none).
  findDuplicateClient: ({ email = '', phone = '' } = {}) => {
    const params = new URLSearchParams();
    if (email) params.set('email', email);
    if (phone) params.set('phone', phone);
    return request(`/clients/duplicate?${params.toString()}`);
  },
  // specs/clients/client-purchases-and-merge.md rules 1-8 — `{ count, totalCents, summaryLabel, incomplete, entries }`, everything the client bought, built by the server.
  getClientPurchases: (id) => request(`/clients/${id}/purchases`),
  // Rules 10, 16 — `{ from, moves, fieldsTaken, fieldsDropped, version }`, or a 409 whose message the dialog shows.
  previewClientMerge: (id, fromId) => request(`/clients/${id}/merge-preview?from=${encodeURIComponent(fromId)}`),
  // Rules 9-16 — merges `fromId` into the record `id` (the one kept); answers the kept client.
  mergeClient: (id, { fromId, version }) => request(`/clients/${id}/merge`, { method: 'POST', body: { fromId, version } }),
  getClientDeleteImpact: (id) => request(`/clients/${id}/delete-impact`),
  cleanupOrphanClients: () => request('/clients/cleanup-orphans', { method: 'POST' }),
  getOrphanClientsPreview: () => request('/clients/cleanup-orphans/preview'),
  cleanupOrphanClientsByIds: (ids) => request('/clients/cleanup-orphans/delete', { method: 'POST', body: { ids } }),
  // Server-side cleanup of a dropped/typed raw string → clean field values
  // (specs/clients/client-contact-smart-input.md). Send any of { address, email, phone }.
  parseClientContact: (payload) => request('/clients/parse-contact', { method: 'POST', body: payload, readOnly: true }),
  createClient: (data) => request('/clients', { method: 'POST', body: data }),
  updateClient: (id, data) => request(`/clients/${id}`, { method: 'PUT', body: data }),
  deleteClient: (id, options = {}) => {
    const params = new URLSearchParams();
    if (options.force) params.set('force', 'true');
    const suffix = params.toString() ? `?${params.toString()}` : '';
    return request(`/clients/${id}${suffix}`, { method: 'DELETE' });
  },
};
