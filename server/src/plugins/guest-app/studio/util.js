/**
 * Small shared helpers of the Studio engine (specs/guest-app/guest-app-studio-subject-interface.md §4.1): dotted paths into a values object, the
 * refusal error the generic routes answer with, and the adapter that runs an Express handler of today's controllers without a socket — so the
 * composite field types reuse the controllers' own validation instead of copying it.
 */

/** `getPath({ wifi: { network: 'a' } }, 'wifi.network')` → `'a'`. */
function getPath(object, path) {
  return String(path).split('.').reduce((value, key) => (value === null || value === undefined ? undefined : value[key]), object);
}

/** A copy of `object` with `path` set (the intermediate objects created or copied). */
function setPath(object, path, value) {
  const [head, ...rest] = String(path).split('.');
  const base = object && typeof object === 'object' ? object : {};
  return { ...base, [head]: rest.length ? setPath(base[head], rest.join('.'), value) : value };
}

/** An error the generic routes turn into `status` + `body`. */
class StudioError extends Error {
  constructor(status, body) {
    super(body.message || body.error || body.code || 'Studio error');
    this.status = status;
    this.body = body;
  }
}

const refuse = (status, code, message, extra = {}) => new StudioError(status, { code, message, ...extra });

/** `{ message, errors }` of a 422: the message is the first refusal, in the order the fields were judged. */
function invalid(errors) {
  const [first] = Object.values(errors);
  return new StudioError(422, { message: first, errors });
}

/**
 * Runs `handler(req, res, next)` of a controller and resolves what it answered: `{ status, body }`. Only the parts of the request a controller
 * reads are given (params, query, body, user, headers, file).
 */
function invoke(handler, request = {}) {
  return new Promise((resolve, reject) => {
    const req = {
      params: {}, query: {}, body: undefined, headers: {}, ...request,
    };
    let status = 200;
    const res = {
      status(code) { status = code; return res; },
      json(body) { resolve({ status, body }); return res; },
      send(body) { resolve({ status, body }); return res; },
      set() { return res; },
    };
    try {
      Promise.resolve(handler(req, res, reject)).catch(reject);
    } catch (error) {
      reject(error);
    }
  });
}

/** `invoke`, throwing the controller's refusal as a `StudioError` when it did not answer 2xx. */
async function invokeOk(handler, request) {
  const { status, body } = await invoke(handler, request);
  if (status >= 400) {
    const message = (body && (body.message || (typeof body.error === 'string' ? body.error : null))) || 'Requête refusée.';
    throw new StudioError(status, { ...(body && typeof body === 'object' ? body : {}), message });
  }
  return body;
}

/** A text of a descriptor: a string, or a function of the environment. */
const textOf = (value, frame) => (typeof value === 'function' ? value(frame) : value);

module.exports = {
  StudioError, getPath, invalid, invoke, invokeOk, refuse, setPath, textOf,
};
