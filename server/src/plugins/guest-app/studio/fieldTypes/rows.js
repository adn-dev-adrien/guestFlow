/**
 * `rows` — a repeated group of sub-fields, « Ajouter » up to `max` (the contacts of a lodging or a bath). The descriptor carries the sub-fields
 * (`props.fields`), the value is the list of rows; a refused sub-field is reported at `<field>.<row>.<subfield>`
 * (specs/guest-app/guest-app-studio-subject-interface.md rules 7, 11).
 */

const { textOf } = require('../util');

// The catalogue's lookup (`get(type)` of `./index`), bound by it when it is built: this file never imports the catalogue that imports it.
let typeOf = null;

const handler = {
  type: 'rows',
  saveable: true,
  validate(def, value, frame, path) {
    const spec = def.rows;
    const label = textOf(def.label, frame) || def.key;
    if (value === null || value === undefined) return { value: [] };
    if (!Array.isArray(value)) return { errors: { [path]: `${label} : une liste est attendue.` } };
    if (value.length > spec.max) return { errors: { [path]: `${label} : ${spec.max} au plus.` } };
    const errors = {};
    const rows = value.map((row, index) => {
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        errors[`${path}.${index}`] = `${label} : une ligne est invalide.`;
        return null;
      }
      const clean = {};
      spec.fields.forEach((sub) => {
        const handler = typeOf(sub.type);
        const checked = handler.validate({ ...sub, trim: sub.trim !== false }, row[sub.key], frame, `${path}.${index}.${sub.key}`);
        if (checked.errors) Object.assign(errors, checked.errors);
        else if (!checked.skip && checked.value !== '' && checked.value !== null && checked.value !== undefined) clean[sub.key] = checked.value;
        else if (sub.constraints && sub.constraints.required) clean[sub.key] = checked.value;
      });
      return clean;
    });
    return Object.keys(errors).length ? { errors } : { value: rows };
  },
  props(def, frame) {
    const spec = def.rows;
    return {
      max: spec.max,
      addLabel: spec.addLabel || 'Ajouter',
      removeLabel: spec.removeLabel || 'Retirer',
      emptyNote: textOf(spec.emptyNote, frame) || null,
      fields: spec.fields.map((sub) => ({
        key: sub.key, type: sub.type, label: textOf(sub.label, frame), help: textOf(sub.help, frame) || null, constraints: sub.constraints || {}, props: sub.props || {},
      })),
    };
  },
};

Object.defineProperty(handler, 'bindCatalogue', { value: (get) => { typeOf = get; } });

module.exports = handler;
