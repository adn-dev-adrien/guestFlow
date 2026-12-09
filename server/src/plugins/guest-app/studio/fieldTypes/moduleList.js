/**
 * `moduleList` — the modules a place offers, each on or off, in order (specs/guest-app/guest-app-studio-subject-interface.md rules 4, 7, 20). The labels, hints
 * and icons are guest-app's module catalogue (`modules.js`, `bathModules.js`) filtered by the subject's `modules.offered`; `locked` modules are always on;
 * a module whose prerequisite is missing carries a `warning` (« Sans tuile tant qu'aucun article n'est en vente »), the same prerequisite the guest's tiles use.
 *
 * value: `[{ key, on, label, labelEn, hint, icon, locked, tile, warning }]` in order; the Studio sends back `[{ key, on }]` in order.
 */

const { textOf } = require('../util');

const offeredOf = (def, frame) => frame.subject.modules.offered;

module.exports = {
  type: 'moduleList',
  saveable: true,
  read(def, frame) {
    const { catalogue } = def;
    const { locked = [], tiles = [] } = frame.subject.modules;
    const facts = frame.facts();
    return catalogue.readModules(frame.stored.modules).filter((m) => offeredOf(def, frame).includes(m.key)).map(({ key, on }) => {
      const entry = catalogue.MODULES.find((m) => m.key === key);
      const prerequisite = catalogue.PREREQUISITES[key];
      return {
        key,
        on: locked.includes(key) ? true : on,
        label: entry.label.fr,
        labelEn: entry.label.en,
        hint: entry.hint,
        icon: entry.icon,
        locked: locked.includes(key),
        tile: tiles.includes(key),
        warning: on && prerequisite && entry.unmet && !prerequisite(facts) ? entry.unmet : null,
      };
    });
  },
  props(def, frame) {
    return { offHint: `Coupé pour ${textOf(def.offFor, frame) || 'ce lieu'}.` };
  },
  validate(def, value, frame, path) {
    const offered = offeredOf(def, frame);
    const locked = frame.subject.modules.locked || [];
    const fail = (message) => ({ errors: { [path]: message } });
    if (!Array.isArray(value) || value.length !== offered.length) return fail('La liste des modules est incomplète.');
    const keys = value.map((m) => (m && m.key));
    if (keys.some((key) => !offered.includes(key)) || new Set(keys).size !== keys.length) return fail('Module inconnu ou en double.');
    if (value.some((m) => typeof m.on !== 'boolean')) return fail('Chaque module est activé ou non.');
    const off = value.find((m) => locked.includes(m.key) && m.on !== true);
    if (off) {
      const entry = def.catalogue.MODULES.find((m) => m.key === off.key);
      return fail(`« ${entry.label.fr} » est toujours affiché.`);
    }
    return { value: value.map(({ key, on }, order) => ({ key, on, order })) };
  },
};
