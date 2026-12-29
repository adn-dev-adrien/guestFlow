/**
 * The Studio engine (specs/guest-app/guest-app-studio-subject-interface.md §4.1): from the subjects the plugins and the core declared, it builds what the Studio shows — the
 * sidebar, each screen with its sections, fields and current values — and runs what the Studio does: save a draft (all or nothing, every refusal named by the path of its
 * field), answer the preview model of a draft, route a composite field's operation or a screen's action. It knows no subject: a subject is a declaration.
 */

const types = require('./fieldTypes');
const { screensOf } = require('./placeScreens');
const { adminView } = require('./fieldTypes/media');
const { createPreviewModels } = require('./previewModels');
const {
  getPath, invalid, refuse, setPath, textOf,
} = require('./util');

const GROUP_TITLES = Object.freeze({ places: 'Lieux', settings: 'Réglages' });
const OUT_OF_APP = 'Hors application';
const MEDIA_TYPES = new Set(['media', 'shopItems', 'bookletPages']);

// §4.1 — the booklet's tables scope a place by a number: a lodging is its property id, a bath is `-resourceId`; the engine derives it from `(type, id)`.
const SCOPE_SIGN = Object.freeze({ lodging: 1, bath: -1 });

const resolve = (value, frame) => (typeof value === 'function' ? value(frame) : value);
const flat = (tpl) => tpl.sections.flatMap((section) => section.fields);

const deepMerge = (base, patch) => Object.entries(patch).reduce((out, [key, value]) => {
  const plain = value && typeof value === 'object' && !Array.isArray(value);
  return { ...out, [key]: plain ? deepMerge(out[key] && typeof out[key] === 'object' ? out[key] : {}, value) : value };
}, { ...base });

function createStudioEngine(deps) {
  const {
    subjects, models, settingsStore, now, controllers, factsOf, resolver, appName,
  } = deps;
  const previews = createPreviewModels({
    models, settingsStore, resolver, controllers, appName,
  });

  const subjectList = () => subjects().filter((s) => s && s.type);
  const subjectOf = (type) => {
    const subject = subjectList().find((s) => s.type === type);
    if (!subject) throw refuse(404, 'SUBJECT_UNAVAILABLE', 'Ce lieu n’est plus proposé dans le Studio');
    return subject;
  };
  const isPlace = (subject) => subject.group === 'places';
  const scopeOf = (subject, id) => (SCOPE_SIGN[subject.type] ? SCOPE_SIGN[subject.type] * Number(id) : null);

  // ---------------------------------------------------------------- stores
  // A subject's values: its own `store`, or — for a place — guest-app's models over `guest_app_subject_values` (they encrypt the wifi password,
  // issue the lodging code and keep the booklet's seed), or the generic row.
  const PLACE_STORES = {
    lodging: {
      read: (id) => {
        const lodging = models.lodgings().get(Number(id));
        return lodging ? {
          enabled: lodging.enabled, heroMediaId: lodging.heroMediaId, modules: lodging.modules, wifi: lodging.wifi, contacts: lodging.contacts, bedPlan: models.lodgings().bedPlanOf(id),
          ...models.lodgings().overflowValuesOf(id),
        } : {};
      },
      write: (id, patch) => {
        const before = models.lodgings().get(Number(id));
        const saved = models.lodgings().save(Number(id), patch);
        // §9 Q1 of the guest-app spec — a lodging entering the app for the first time starts with the neutral pages.
        if (saved && saved.enabled && before && !before.enabled) models.booklet().seedPlaceholders(Number(id), now());
      },
    },
    bath: {
      read: (id) => {
        const space = models.bathSpaces().get(Number(id));
        return space ? {
          enabled: space.enabled, heroMediaId: space.heroMediaId, modules: space.modules, contacts: space.contacts, giftUrl: space.giftUrl, bookUrl: space.bookUrl,
        } : {};
      },
      write: (id, patch) => { models.bathSpaces().save(Number(id), patch, now()); },
    },
  };
  const genericStore = (subject) => ({
    read: (id) => models.subjectValues().read(subject.type, id),
    write: (id, patch) => { models.subjectValues().merge(subject.type, id, patch, now()); },
  });
  const storeOf = (subject) => subject.store || PLACE_STORES[subject.type] || genericStore(subject);

  // ---------------------------------------------------------------- instances
  function instancesOf(subject) {
    if (subject.singleton) return [{ id: 'main', name: subject.label.many }];
    return (subject.instances() || []).map((i) => ({ id: String(i.id), name: i.name }));
  }
  function instanceOf(subject, rawId) {
    const found = instancesOf(subject).find((i) => i.id === String(rawId));
    if (!found) throw refuse(404, 'INSTANCE_NOT_FOUND', 'Ce lieu n’existe plus dans GuestFlow.');
    return found;
  }
  const stateOf = (subject, id) => {
    if (!isPlace(subject)) return { enabled: true, stateLabel: null };
    const { enabled } = storeOf(subject).read(id);
    return { enabled: Boolean(enabled), stateLabel: enabled ? null : OUT_OF_APP };
  };
  const placeInstances = (type = null) => subjectList().filter((s) => isPlace(s) && (!type || s.type === type)).flatMap((s) => instancesOf(s).map((i) => ({
    type: s.type, id: i.id, name: i.name, ...stateOf(s, i.id),
  })));

  // ---------------------------------------------------------------- environment
  function makeEnv(subject, instance, { lang = 'fr', req = null, draft = null } = {}) {
    const stored = storeOf(subject).read(instance.id) || {};
    const frame = {
      subject,
      type: subject.type,
      id: instance.id,
      name: instance.name,
      scope: scopeOf(subject, instance.id),
      lang,
      req,
      user: req && req.user,
      deps,
      stored,
      draft,
      values: {},
      factsFor: (values) => ({ ...(isPlace(subject) ? factsOf(subject.card.kind, instance.id, values) : {}), ...(subject.facts ? subject.facts(instance.id) : {}) }),
      placeInstances,
      bookletTargets: () => subjectList().filter((s) => isPlace(s) && (s.capabilities || []).includes('booklet') && SCOPE_SIGN[s.type]).flatMap((s) => instancesOf(s).map((i) => ({
        key: `${s.type}:${i.id}`, type: s.type, id: i.id, name: i.name, scope: scopeOf(s, i.id), self: s.type === subject.type && i.id === instance.id,
      }))),
      placeRecord: () => (subject.card.kind === 'session' ? models.bathSpaces().get(Number(instance.id)) : models.lodgings().get(Number(instance.id))),
    };
    frame.facts = () => frame.factsFor(stored);
    return frame;
  }

  // ---------------------------------------------------------------- descriptors
  const handlerOf = (def) => {
    const handler = types.get(def.type);
    if (!handler) throw new Error(`[guest-app studio] unknown field type "${def.type}" (field "${def.key}")`);
    return handler;
  };

  async function describeField(frame, def) {
    const handler = handlerOf(def);
    let value;
    if (def.read) value = await def.read(frame);
    else if (handler.read) value = await handler.read(def, frame);
    else value = getPath(frame.stored, def.key);
    if (value === undefined || (value === null && def.type === 'text')) value = def.type === 'text' ? '' : null;
    const props = { ...(handler.props ? await handler.props(def, frame) : {}), ...(def.props || {}) };
    return {
      key: def.key,
      type: def.type,
      label: textOf(def.label, frame) || null,
      help: textOf(def.help, frame) || null,
      value,
      constraints: def.constraints || {},
      readOnly: Boolean(def.readOnly) || def.type === 'readOnly',
      link: def.link || null,
      visibleWhen: def.visibleWhen || null,
      hidden: Boolean(def.hidden),
      ...(def.options ? { options: resolve(def.options, frame) } : {}),
      ...(def.type === 'action' ? { icon: def.icon || null, disabled: Boolean(def.disabled && def.disabled(frame)) } : {}),
      props,
    };
  }

  async function describeScreen(subject, instance, tpl, req) {
    const frame = makeEnv(subject, instance, { req });
    const sections = [];
    for (const section of tpl.sections) {
      // eslint-disable-next-line no-await-in-loop
      const fields = await Promise.all(section.fields.map((def) => describeField(frame, def)));
      sections.push({
        key: section.key,
        title: resolve(section.title, frame) || null,
        description: resolve(section.description, frame) || null,
        toggle: section.toggle || null,
        offNote: section.offNote || null,
        fields,
      });
    }
    const hasMedia = flat(tpl).some((def) => MEDIA_TYPES.has(def.type));
    return {
      key: tpl.key,
      title: tpl.title,
      icon: tpl.icon,
      chip: subject.singleton ? null : instance.name,
      previewTitle: tpl.preview ? `Aperçu · ${instance.name}` : null,
      save: tpl.save,
      preview: tpl.preview || null,
      savedMessage: tpl.savedMessage || null,
      actions: (tpl.actions || []).map((a) => ({
        key: a.key, label: a.label, icon: a.icon, color: a.color || 'default', tooltip: resolve(a.tooltip, frame) || a.label, disabled: Boolean(a.disabled && a.disabled(frame)), confirm: a.confirm || null,
      })),
      sections,
      ...(hasMedia ? { media: models.media().list().map(adminView) } : {}),
      subject: { type: subject.type, id: instance.id, slug: subject.slug },
    };
  }

  function screenTemplate(subject, key) {
    const tpl = screensOf(subject).find((s) => s.key === key);
    if (!tpl) throw refuse(404, 'SCREEN_NOT_FOUND', 'Cet écran n’existe pas.');
    return tpl;
  }

  // ---------------------------------------------------------------- validation
  const draftValue = (frame, key) => (frame.draft && Object.prototype.hasOwnProperty.call(frame.draft, key) ? frame.draft[key] : getPath(frame.stored, key));
  function isVisible(frame, def) {
    const rule = def.visibleWhen;
    if (!rule) return true;
    const current = draftValue(frame, rule.field);
    return Array.isArray(rule.equals) ? rule.equals.includes(current) : current === rule.equals;
  }

  /**
   * Judges the fields of `tpl` the draft names (all of them on a save, each present key on a preview): every refusal at once, by field path. `frame.values` receives the
   * normalised value of each accepted field.
   */
  function validate(frame, tpl, { saving = false } = {}) {
    const errors = {};
    flat(tpl).forEach((def) => {
      const handler = handlerOf(def);
      if (!handler.saveable || def.readOnly || !isVisible(frame, def)) return;
      if (!Object.prototype.hasOwnProperty.call(frame.draft, def.key)) {
        // A save that does not name a required field still needs it, once the draft makes it visible (« À retirer » with no pickup place stored, the wifi
        // switched on with no network stored): the stored value is judged, as the former routes did.
        if (saving && def.constraints && def.constraints.required && def.type === 'text') {
          const stored = getPath(frame.stored, def.key);
          const checked = handler.validate(def, stored === undefined ? null : stored, frame, def.key);
          if (checked.errors) Object.assign(errors, checked.errors);
        }
        return;
      }
      const checked = handler.validate(def, frame.draft[def.key], frame, def.key);
      if (checked.skip) return;
      if (checked.errors) { Object.assign(errors, checked.errors); return; }
      const message = def.check ? def.check(checked.value, frame) : null;
      if (message) { errors[def.key] = message; return; }
      frame.values[def.key] = checked.value;
    });
    return errors;
  }

  /** The nested patch of the simple, stored fields among `frame.values`: `{ wifi: { network } }` for the key `wifi.network`. */
  function storePatch(frame, tpl) {
    return flat(tpl).reduce((patch, def) => {
      const handler = handlerOf(def);
      const present = Object.prototype.hasOwnProperty.call(frame.values, def.key);
      if (!present || handler.write || def.transient || def.read) return patch;
      return setPath(patch, def.key, frame.values[def.key]);
    }, {});
  }

  /**
   * specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 9 — a draft naming a key the screen no longer saves (the destination, the estate's position,
   * the contacts, from a Studio built before they left) is refused field by field, so the rest of it is not written.
   */
  function unknownKeys(tpl, values) {
    const known = new Set(flat(tpl).filter((def) => handlerOf(def).saveable && !def.readOnly).map((def) => def.key));
    return Object.keys(values).filter((key) => !known.has(key));
  }

  function requireDraft(values) {
    if (!values || typeof values !== 'object' || Array.isArray(values)) throw invalid({ values: 'Requête invalide.' });
    return values;
  }

  // ---------------------------------------------------------------- public API
  function listSubjects() {
    const groups = Object.entries(GROUP_TITLES).map(([key, title]) => ({
      key,
      title,
      subjects: subjectList().filter((s) => s.group === key).sort((a, b) => a.order - b.order || a.slug.localeCompare(b.slug)).map((s) => ({
        type: s.type,
        slug: s.slug,
        label: s.label,
        icon: s.icon,
        singleton: Boolean(s.singleton),
        instances: s.singleton ? [] : instancesOf(s).map((i) => ({ ...i, ...stateOf(s, i.id) })),
        screens: screensOf(s).map(({ key: screen, title: screenTitle, icon }) => ({ key: screen, title: screenTitle, icon })),
      })),
    })).filter((g) => g.subjects.length);
    return { groups };
  }

  async function screen(type, rawId, key, { req = null } = {}) {
    const subject = subjectOf(type);
    const instance = instanceOf(subject, rawId);
    return describeScreen(subject, instance, screenTemplate(subject, key), req);
  }

  async function save(type, rawId, key, values, { req = null } = {}) {
    const subject = subjectOf(type);
    const instance = instanceOf(subject, rawId);
    const tpl = screenTemplate(subject, key);
    if (tpl.save !== 'bar') throw refuse(400, 'NOT_SAVABLE', 'Cet écran s’enregistre champ par champ.');
    const frame = makeEnv(subject, instance, { req, draft: requireDraft(values) });
    const errors = validate(frame, tpl, { saving: true });
    unknownKeys(tpl, frame.draft).forEach((key) => { errors[key] = 'Champ inconnu.'; });
    const patch = storePatch(frame, tpl);
    if (!Object.keys(errors).length && subject.validate) {
      Object.assign(errors, subject.validate(instance.id, deepMerge(frame.stored, patch), frame) || {});
    }
    if (Object.keys(errors).length) throw invalid(errors);
    const store = storeOf(subject);
    const run = deps.db().transaction(() => {
      if (Object.keys(patch).length) store.write(instance.id, patch);
      flat(tpl).forEach((def) => {
        const handler = handlerOf(def);
        if (handler.write && Object.prototype.hasOwnProperty.call(frame.values, def.key)) handler.write(def, frame.values[def.key], frame);
      });
    });
    run();
    return { screen: await describeScreen(subject, instance, tpl, req), instance: stateOf(subject, instance.id) };
  }

  async function preview(type, rawId, key, { values, lang = 'fr', focus = null, req = null } = {}) {
    const subject = subjectOf(type);
    const instance = instanceOf(subject, rawId);
    const tpl = screenTemplate(subject, key);
    if (!tpl.preview) return { model: null };
    const frame = makeEnv(subject, instance, { req, draft: requireDraft(values || {}), lang });
    const errors = validate(frame, tpl);
    if (Object.keys(errors).length) throw invalid(errors);
    const effective = deepMerge(frame.stored, storePatch(frame, tpl));
    let model;
    if (tpl.preview === 'home') model = previews.home(frame, effective, lang);
    else if (tpl.preview === 'page') model = await previews.page(frame, focus, lang);
    else if (tpl.preview === 'shop') model = await previews.shop(frame, Array.isArray(frame.draft.items) ? frame.draft.items : null, lang);
    else if (tpl.preview === 'bedPlan') model = previews.bedPlan(frame, effective, lang);
    else model = await previews.smartHome(frame, Array.isArray(frame.draft.blocks) ? frame.draft.blocks : null, lang);
    return { model };
  }

  /** `POST …/fields/:field/ops/:op` (rule 8): the field's type handler routes the operation. */
  async function op(type, rawId, fieldKey, opName, { body = {}, req = null } = {}) {
    const subject = subjectOf(type);
    const instance = instanceOf(subject, rawId);
    const def = screensOf(subject).flatMap(flat).find((d) => d.key === fieldKey);
    const handler = def && handlerOf(def);
    const run = handler && handler.ops && Object.prototype.hasOwnProperty.call(handler.ops, opName) ? handler.ops[opName] : null;
    if (!run) throw refuse(404, 'OP_NOT_FOUND', 'Opération inconnue.');
    return run(def, makeEnv(subject, instance, { req }), body || {}, req || {});
  }

  /** `POST …/screens/:screen/actions/:action`: a screen's button or an `action` field. → `{ screen?, open?, message? }`. */
  async function action(type, rawId, key, actionKey, { body = {}, req = null } = {}) {
    const subject = subjectOf(type);
    const instance = instanceOf(subject, rawId);
    const tpl = screenTemplate(subject, key);
    const declared = (tpl.actions || []).some((a) => a.key === actionKey) || flat(tpl).some((d) => d.type === 'action' && d.key === actionKey);
    if (!declared) throw refuse(404, 'ACTION_NOT_FOUND', 'Action inconnue.');
    const frame = makeEnv(subject, instance, { req });
    if (actionKey === 'publish') {
      const def = flat(tpl).find((d) => d.type === 'bookletPages');
      await types.get('bookletPages').ops.publish(def, frame, body || {}, req || {});
      return { screen: await describeScreen(subject, instance, tpl, req), message: `Livret de ${instance.name} publié.` };
    }
    const custom = subject.actions && subject.actions[actionKey];
    if (!custom) throw refuse(404, 'ACTION_NOT_FOUND', 'Action inconnue.');
    const result = await custom.run(frame, body || {});
    return { ...(result.screen ? { screen: await describeScreen(subject, instance, tpl, req) } : {}), ...(result.open ? { open: result.open } : {}), ...(result.message ? { message: result.message } : {}) };
  }

  return {
    action, listSubjects, op, preview, save, screen,
  };
}

module.exports = { createStudioEngine };
