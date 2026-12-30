/**
 * The studio's one door to GuestFlow: `/api/guest-app/studio/subjects/**` with the admin session cookie
 * (specs/guest-app/guest-app-studio-subject-interface.md §4.3, same origin as GuestFlow). A dead session sends the operator to
 * GuestFlow's login, which brings them back here; every other refusal surfaces the server's French message as it is, with its
 * `errors` by field path (rule 11).
 */
const BASE = '/api/guest-app';

export const LOGIN_PATH = '/login';

/** The login URL that brings the operator back to where they were. */
export function loginUrl(location = window.location) {
  return `${LOGIN_PATH}?next=${encodeURIComponent(`${location.pathname}${location.search}`)}`;
}

// The loader's bare code for every route of the plugin switched off (rule 63): never shown as it is.
const PLUGIN_INACTIVE = 'PLUGIN_INACTIVE';

function toError(status, body) {
  if (body && body.error === PLUGIN_INACTIVE) return Object.assign(new Error('Module inactif.'), { status, code: PLUGIN_INACTIVE });
  const message = (body && (typeof body.error === 'string' ? body.error : body.message)) || 'Le serveur ne répond pas correctement.';
  return Object.assign(new Error(message), {
    status, code: body && body.code, ...(body && body.errors ? { errors: body.errors } : {}), ...(body && body.field ? { field: body.field } : {}),
  });
}

async function request(path, { method = 'GET', body, raw = false } = {}) {
  let res;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      credentials: 'include',
      headers: body instanceof FormData || body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body instanceof FormData || body === undefined ? body : JSON.stringify(body),
    });
  } catch {
    throw Object.assign(new Error('Connexion au serveur impossible.'), { status: 0, code: 'NETWORK' });
  }
  if (res.status === 401) {
    window.location.assign(loginUrl());
    throw Object.assign(new Error('Session expirée.'), { status: 401 });
  }
  if (!res.ok) throw toError(res.status, await res.json().catch(() => null));
  if (raw) return res;
  return res.json();
}

const enc = encodeURIComponent;
const at = ({ type, id }) => `/studio/subjects/${enc(type)}/${enc(id)}`;

/** `subject` is `{ type, id }` (the id is `main` for a singleton). */
export const api = {
  subjects: () => request('/studio/subjects'),
  screen: (subject, screen) => request(`${at(subject)}/screens/${enc(screen)}`),
  saveScreen: (subject, screen, values) => request(`${at(subject)}/screens/${enc(screen)}`, { method: 'PUT', body: { values } }),
  previewScreen: (subject, screen, body) => request(`${at(subject)}/screens/${enc(screen)}/preview`, { method: 'POST', body }),
  runAction: (subject, screen, action, body = {}) => request(`${at(subject)}/screens/${enc(screen)}/actions/${enc(action)}`, { method: 'POST', body }),
  /** A composite field's operation (rule 8): JSON, or a `FormData` for an upload. */
  op: (subject, field, op, body = {}) => request(`${at(subject)}/fields/${enc(field)}/ops/${enc(op)}`, { method: 'POST', body }),
  /** specs/guest-app/guest-app-estate-map.md rule 29 — a card's recipe (`.zip`): its refusals are `errors: [{ field, message }]`. */
  importEstateCard: (form) => request('/estate-cards/import', { method: 'POST', body: form }),
  estateRecipeUrl: (id) => `${BASE}/estate-cards/${enc(id)}/recipe`,
};
