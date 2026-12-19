// The promo-codes plugin's admin endpoints (`/api/plugins/promo-codes/**`, specs/site/promo-codes.md §4.3), reached through the core's generic `api.pluginRequest`.
import { api } from '../sdk';

const call = (path, options) => api.pluginRequest(`/plugins/promo-codes${path}`, options);

export default {
  list: () => call(''),
  targets: () => call('/targets'),
  generate: () => call('/generate'),
  create: (body) => call('', { method: 'POST', body }),
  update: (id, body) => call(`/${id}`, { method: 'PUT', body }),
  remove: (id) => call(`/${id}`, { method: 'DELETE' }),
  uses: (id) => call(`/${id}/uses`),
  releaseUse: (id, useId) => call(`/${id}/uses/${useId}/release`, { method: 'POST' }),
};
