/**
 * `weeklyHours` and `dateExceptions` — the service hours (specs/guest-app/guest-app.md rule 40, studio-subject-interface rule 7): the week's ranges, Monday first, and the
 * exception dates (a closed day or other ranges). The hours are shared by every lodging unless a lodging holds its own; the scope is the `hoursScope` field of the screen
 * (`shared` or a property id) and the operation `read` fetches another scope's hours. Judged by today's `serviceHoursInputError`, written by the service-hours model.
 *
 * values: `weekly` `{ '0'…'6': [{ from, to }] }`, `exceptions` `[{ date, closed: true } | { date, ranges }]`; `hoursScope` and `hoursOwn` (« Définir ses propres horaires ») ride beside them.
 */

const { serviceHoursInputError, toConfig } = require('../../controllers/serviceHoursController');
const { refuse } = require('../util');

const SHARED = 'shared';
const DAYS = Object.freeze([
  { key: '1', label: 'Lundi' }, { key: '2', label: 'Mardi' }, { key: '3', label: 'Mercredi' }, { key: '4', label: 'Jeudi' },
  { key: '5', label: 'Vendredi' }, { key: '6', label: 'Samedi' }, { key: '0', label: 'Dimanche' },
]);
const EMPTY_WEEK = () => Object.fromEntries(DAYS.map((d) => [d.key, []]));

const scopeOf = (value) => (value === undefined || value === null || value === SHARED ? SHARED : String(value));
const propertyOf = (scope) => (scope === SHARED ? null : Number(scope));

const hoursOf = (config) => ({
  weekly: Object.fromEntries(DAYS.map((d) => [d.key, (config.weekly && config.weekly[d.key]) || []])),
  exceptions: (config.exceptions || []).map((e) => (e.closed ? { date: e.date, closed: true } : { date: e.date, ranges: e.ranges || [] })),
});

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The hours of a scope as the Studio edits them, with whether the scope follows the shared hours. */
function readScope(env, scope) {
  const model = env.deps.models.serviceHours();
  if (scope !== SHARED && !model.propertyExists(Number(scope))) throw refuse(404, 'SCOPE_NOT_FOUND', 'Logement introuvable');
  const config = model.read(propertyOf(scope));
  return { ...hoursOf(config), scope, followsShared: scope !== SHARED && Boolean(config.shared) };
}

const draftScope = (env) => scopeOf(env.draft && env.draft.hoursScope);

/** Writes the hours of the draft's scope, once per save: the week and its exceptions are one record. A scope that follows the shared hours is written only when it is made its own. */
function saveHours(env) {
  const scope = draftScope(env);
  const current = readScope(env, scope);
  const weekly = env.values.weekly !== undefined ? env.values.weekly : current.weekly;
  const exceptions = env.values.exceptions !== undefined ? env.values.exceptions : current.exceptions;
  const next = hoursOf({ weekly, exceptions });
  if (same(next, { weekly: current.weekly, exceptions: current.exceptions }) && !(scope !== SHARED && env.values.hoursOwn === true)) return;
  env.deps.models.serviceHours().save(propertyOf(scope), toConfig({ weekly, exceptions }));
}

const weeklyHours = {
  type: 'weeklyHours',
  saveable: true,
  read: (def, env) => readScope(env, scopeOf(env.stored.hoursScope)).weekly,
  props: (def, env) => ({
    days: DAYS,
    maxRanges: 3,
    scopeField: 'hoursScope',
    ownField: 'hoursOwn',
    followsShared: readScope(env, SHARED).followsShared,
    closedLabel: 'Fermé.',
    texts: {
      followsShared: '{name} suit les horaires communs à tous les logements.',
      defineOwn: 'Définir ses propres horaires',
      hasOwn: '{name} a ses propres horaires.',
      backToShared: 'Revenir aux horaires communs',
      backToSharedDone: 'Ce logement suit de nouveau les horaires communs.',
    },
  }),
  validate(def, value, env, path) {
    const weekly = { ...EMPTY_WEEK(), ...(value && typeof value === 'object' && !Array.isArray(value) ? value : {}) };
    const error = serviceHoursInputError({ weekly, exceptions: [] });
    return error ? { errors: { [path]: error } } : { value: weekly };
  },
  write: (def, value, env) => saveHours(env),
  ops: {
    read: async (def, env, body) => {
      const scope = scopeOf(body && body.scope);
      return readScope(env, scope);
    },
    backToShared: async (def, env, body) => {
      const scope = scopeOf(body && body.scope);
      if (scope === SHARED) throw refuse(400, 'NOT_A_LODGING_SCOPE', 'Les horaires communs n’ont rien à quitter.');
      readScope(env, scope);
      env.deps.models.serviceHours().save(propertyOf(scope), toConfig({ weekly: EMPTY_WEEK(), exceptions: [] }));
      return { ...readScope(env, scope), message: 'Ce logement suit de nouveau les horaires communs.' };
    },
  },
};

const dateExceptions = {
  type: 'dateExceptions',
  saveable: true,
  read: (def, env) => readScope(env, scopeOf(env.stored.hoursScope)).exceptions,
  props: () => ({
    emptyNote: 'Aucune exception.',
    closeLabel: 'Fermer ce jour',
    differentLabel: 'Horaires différents',
    openLabel: 'Ouvrir avec des plages',
    dateLabel: 'Date',
    removeLabel: 'Retirer l’exception',
    defaultRanges: [{ from: '09:00', to: '12:00' }],
  }),
  validate(def, value, env, path) {
    const exceptions = Array.isArray(value) ? value : [];
    const scope = draftScope(env);
    const stored = scope !== SHARED && !env.deps.models.serviceHours().propertyExists(Number(scope)) ? new Set() : env.deps.models.serviceHours().storedExceptionDates(propertyOf(scope));
    const error = serviceHoursInputError({ weekly: EMPTY_WEEK(), exceptions }, stored);
    return error ? { errors: { [path]: error } } : { value: exceptions };
  },
  // Written with the week, in one go: the hours of a scope are one record, saved once.
  write: (def, value, env) => { if (env.values.weekly === undefined) saveHours(env); },
};

module.exports = { dateExceptions, weeklyHours };
