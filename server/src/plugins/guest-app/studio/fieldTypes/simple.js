/**
 * The simple field types of the catalogue (specs/guest-app/guest-app-studio-subject-interface.md rule 7): `switch`, `text`, `bilingualText`, `url`,
 * `number`, `choice`, `checkboxes`, `position`, `readOnly`, `action`. Each has one server validator; the Studio has one renderer for it.
 *
 * `validate(def, value, frame, path)` → `{ value }` (the normalised value to store) or `{ errors: { [path]: message } }`. A message names its field by its label.
 */

const { getPath, textOf } = require('../util');

const HTTPS = /^https:\/\/[^\s]{1,300}$/;
const label = (def, frame) => textOf(def.label, frame) || def.key;
const optionValues = (def, frame) => (textOf(def.options, frame) || []).map((o) => o.value);
const fail = (path, message) => ({ errors: { [path]: message } });
const isText = (value) => typeof value === 'string';

const text = {
  type: 'text',
  saveable: true,
  validate(def, value, frame, path) {
    const c = def.constraints || {};
    // `requiredMessage`: the sentence a subject keeps for a missing value (the wifi's, the contact's), as `patternMessage` is for a pattern.
    const missing = c.requiredMessage || `${label(def, frame)} : à renseigner.`;
    if (value === null || value === undefined) return c.required ? fail(path, missing) : { value: '' };
    if (!isText(value)) return fail(path, `${label(def, frame)} : un texte est attendu.`);
    const next = def.trim ? value.trim() : value;
    if (c.required && !next.trim()) return fail(path, missing);
    if (c.maxLength && next.length > c.maxLength) return fail(path, `${label(def, frame)} : ${c.maxLength} caractères au plus.`);
    if (c.pattern && next && !new RegExp(c.pattern).test(next)) return fail(path, c.patternMessage || `${label(def, frame)} : format invalide.`);
    return { value: next };
  },
};

const bilingualText = {
  type: 'bilingualText',
  saveable: true,
  validate(def, value, frame, path) {
    const c = def.constraints || {};
    const pair = value && typeof value === 'object' && !Array.isArray(value) ? value : { fr: '', en: '' };
    const errors = {};
    ['fr', 'en'].forEach((lang) => {
      const part = pair[lang] === undefined || pair[lang] === null ? '' : pair[lang];
      if (!isText(part)) errors[`${path}.${lang}`] = `${label(def, frame)} : un texte est attendu.`;
      else if (c.maxLength && part.length > c.maxLength) errors[`${path}.${lang}`] = `${label(def, frame)} : ${c.maxLength} caractères au plus.`;
    });
    if (c.required && !String(pair.fr || '').trim()) errors[`${path}.fr`] = `${label(def, frame)} : à renseigner en français.`;
    return Object.keys(errors).length ? { errors } : { value: { fr: pair.fr || '', en: pair.en || '' } };
  },
};

const url = {
  type: 'url',
  saveable: true,
  validate(def, value, frame, path) {
    const empty = value === null || value === undefined || value === '';
    if (empty) return def.constraints && def.constraints.required ? fail(path, `${label(def, frame)} : à renseigner.`) : { value: '' };
    if (!isText(value) || !HTTPS.test(value)) return fail(path, 'L’adresse doit commencer par https://.');
    return { value };
  },
};

const number = {
  type: 'number',
  saveable: true,
  validate(def, value, frame, path) {
    const c = def.constraints || {};
    if (value === null || value === undefined || value === '') return c.required ? fail(path, `${label(def, frame)} : à renseigner.`) : { value: null };
    const n = Number(value);
    if (!Number.isFinite(n)) return fail(path, `${label(def, frame)} : un nombre est attendu.`);
    if ((c.min !== undefined && n < c.min) || (c.max !== undefined && n > c.max)) {
      const range = c.min !== undefined && c.max !== undefined ? `entre ${c.min} et ${c.max}` : (c.min !== undefined ? `au moins ${c.min}` : `au plus ${c.max}`);
      return fail(path, `${label(def, frame)} : ${range}${c.unit ? ` ${c.unit}` : ''}.`);
    }
    if (c.step && Number.isInteger(c.step) && !Number.isInteger(n)) return fail(path, `${label(def, frame)} : un nombre entier est attendu.`);
    return { value: n };
  },
};

const choice = {
  type: 'choice',
  saveable: true,
  validate(def, value, frame, path) {
    const options = optionValues(def, frame);
    if (!options.includes(value)) return fail(path, `${label(def, frame)} : choisir parmi les propositions.`);
    return { value };
  },
};

const checkboxes = {
  type: 'checkboxes',
  saveable: true,
  validate(def, value, frame, path) {
    const options = optionValues(def, frame);
    if (!Array.isArray(value) || value.some((v) => !options.includes(v)) || new Set(value).size !== value.length) return fail(path, `${label(def, frame)} : choisir parmi les propositions.`);
    return { value };
  },
};

const position = {
  type: 'position',
  saveable: true,
  validate(def, value, frame, path) {
    const c = def.constraints || {};
    if (value === null || value === undefined || value === '') return c.required ? fail(path, `${label(def, frame)} : à renseigner.`) : { value: '' };
    if (!isText(value)) return fail(path, `${label(def, frame)} : un texte est attendu.`);
    return { value: value.trim() };
  },
};

const switchType = {
  type: 'switch',
  saveable: true,
  validate(def, value, frame, path) {
    if (typeof value !== 'boolean') return fail(path, `${label(def, frame)} : oui ou non.`);
    return { value };
  },
};

/** « Nom · Rôle · Téléphone » — one line of the shared contacts a place shows read-only. */
const contactLine = (contact) => [contact.name, contact.role, contact.phone].filter(Boolean).join(' · ');

const readOnly = {
  type: 'readOnly',
  saveable: false,
  validate: () => ({ skip: true }),
  /**
   * `lines: 'contacts'` (specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 5) draws the GuestFlow contact list the place reads, one line per contact,
   * « — » when there is none; any other readOnly field shows the stored value of its key.
   */
  read(def, frame) {
    if (def.lines === 'contacts') {
      const rows = Array.isArray(frame.stored.contacts) ? frame.stored.contacts : [];
      return rows.length ? rows.map(contactLine) : '—';
    }
    return getPath(frame.stored, def.key);
  },
};

const action = {
  type: 'action',
  saveable: false,
  validate: () => ({ skip: true }),
};

module.exports = {
  action, bilingualText, checkboxes, choice, number, position, readOnly, switch: switchType, text, url,
};
