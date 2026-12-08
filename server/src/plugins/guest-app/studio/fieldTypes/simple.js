/**
 * The simple field types of the catalogue (specs/guest-app/guest-app-studio-subject-interface.md rule 7): `switch`, `text`, `bilingualText`, `url`,
 * `number`, `choice`, `checkboxes`, `position`, `readOnly`, `action`. Each has one server validator; the Studio has one renderer for it.
 *
 * `validate(def, value, env, path)` → `{ value }` (the normalised value to store) or `{ errors: { [path]: message } }`. A message names its field by its label.
 */

const { textOf } = require('../util');

const HTTPS = /^https:\/\/[^\s]{1,300}$/;
const label = (def, env) => textOf(def.label, env) || def.key;
const optionValues = (def, env) => (textOf(def.options, env) || []).map((o) => o.value);
const fail = (path, message) => ({ errors: { [path]: message } });
const isText = (value) => typeof value === 'string';

const text = {
  type: 'text',
  saveable: true,
  validate(def, value, env, path) {
    const c = def.constraints || {};
    if (value === null || value === undefined) return c.required ? fail(path, `${label(def, env)} : à renseigner.`) : { value: '' };
    if (!isText(value)) return fail(path, `${label(def, env)} : un texte est attendu.`);
    const next = def.trim ? value.trim() : value;
    if (c.required && !next.trim()) return fail(path, `${label(def, env)} : à renseigner.`);
    if (c.maxLength && next.length > c.maxLength) return fail(path, `${label(def, env)} : ${c.maxLength} caractères au plus.`);
    if (c.pattern && next && !new RegExp(c.pattern).test(next)) return fail(path, c.patternMessage || `${label(def, env)} : format invalide.`);
    return { value: next };
  },
};

const bilingualText = {
  type: 'bilingualText',
  saveable: true,
  validate(def, value, env, path) {
    const c = def.constraints || {};
    const pair = value && typeof value === 'object' && !Array.isArray(value) ? value : { fr: '', en: '' };
    const errors = {};
    ['fr', 'en'].forEach((lang) => {
      const part = pair[lang] === undefined || pair[lang] === null ? '' : pair[lang];
      if (!isText(part)) errors[`${path}.${lang}`] = `${label(def, env)} : un texte est attendu.`;
      else if (c.maxLength && part.length > c.maxLength) errors[`${path}.${lang}`] = `${label(def, env)} : ${c.maxLength} caractères au plus.`;
    });
    if (c.required && !String(pair.fr || '').trim()) errors[`${path}.fr`] = `${label(def, env)} : à renseigner en français.`;
    return Object.keys(errors).length ? { errors } : { value: { fr: pair.fr || '', en: pair.en || '' } };
  },
};

const url = {
  type: 'url',
  saveable: true,
  validate(def, value, env, path) {
    const empty = value === null || value === undefined || value === '';
    if (empty) return def.constraints && def.constraints.required ? fail(path, `${label(def, env)} : à renseigner.`) : { value: '' };
    if (!isText(value) || !HTTPS.test(value)) return fail(path, 'L’adresse doit commencer par https://.');
    return { value };
  },
};

const number = {
  type: 'number',
  saveable: true,
  validate(def, value, env, path) {
    const c = def.constraints || {};
    if (value === null || value === undefined || value === '') return c.required ? fail(path, `${label(def, env)} : à renseigner.`) : { value: null };
    const n = Number(value);
    if (!Number.isFinite(n)) return fail(path, `${label(def, env)} : un nombre est attendu.`);
    if ((c.min !== undefined && n < c.min) || (c.max !== undefined && n > c.max)) {
      const range = c.min !== undefined && c.max !== undefined ? `entre ${c.min} et ${c.max}` : (c.min !== undefined ? `au moins ${c.min}` : `au plus ${c.max}`);
      return fail(path, `${label(def, env)} : ${range}${c.unit ? ` ${c.unit}` : ''}.`);
    }
    if (c.step && Number.isInteger(c.step) && !Number.isInteger(n)) return fail(path, `${label(def, env)} : un nombre entier est attendu.`);
    return { value: n };
  },
};

const choice = {
  type: 'choice',
  saveable: true,
  validate(def, value, env, path) {
    const options = optionValues(def, env);
    if (!options.includes(value)) return fail(path, `${label(def, env)} : choisir parmi les propositions.`);
    return { value };
  },
};

const checkboxes = {
  type: 'checkboxes',
  saveable: true,
  validate(def, value, env, path) {
    const options = optionValues(def, env);
    if (!Array.isArray(value) || value.some((v) => !options.includes(v)) || new Set(value).size !== value.length) return fail(path, `${label(def, env)} : choisir parmi les propositions.`);
    return { value };
  },
};

const position = {
  type: 'position',
  saveable: true,
  validate(def, value, env, path) {
    const c = def.constraints || {};
    if (value === null || value === undefined || value === '') return c.required ? fail(path, `${label(def, env)} : à renseigner.`) : { value: '' };
    if (!isText(value)) return fail(path, `${label(def, env)} : un texte est attendu.`);
    return { value: value.trim() };
  },
};

const switchType = {
  type: 'switch',
  saveable: true,
  validate(def, value, env, path) {
    if (typeof value !== 'boolean') return fail(path, `${label(def, env)} : oui ou non.`);
    return { value };
  },
};

const readOnly = {
  type: 'readOnly',
  saveable: false,
  validate: () => ({ skip: true }),
};

const action = {
  type: 'action',
  saveable: false,
  validate: () => ({ skip: true }),
};

module.exports = {
  action, bilingualText, checkboxes, choice, number, position, readOnly, switch: switchType, text, url,
};
