/**
 * `bookletPages` — a place's booklet (specs/guest-app/guest-app.md rules 16-20, 48-49; studio-subject-interface rules 7-8): its pages, their order and visibility, the page being edited,
 * its blocks, sharing a page with other places, « Publier ». Two modes follow the place's scope: `author` (a lodging writes pages) and `place` (a bath only places pages of the library,
 * bath-session-access rule 12). Every operation is today's studio controller behind `ops/:op`; each answers the fresh `value` where the list changed.
 *
 * value: the booklet `{ pages, version, upToDate, untranslated, versionLine }`.
 * props: `mode`, `blockTypes`, `pageIcons`, `targets` (the booklets a page may be shared with), `library` (place mode: the pages that can be placed), `soldItems`, `placeCategories`, `texts`.
 */

const { CATEGORIES } = require('../../places');
const { invokeOk } = require('../util');
const { listFor } = require('./shopItems');

const BLOCK_TYPES = Object.freeze([
  { type: 'text', label: 'Texte' }, { type: 'image', label: 'Image' }, { type: 'gallery', label: 'Galerie' }, { type: 'callout', label: 'Encadré' },
  { type: 'steps', label: 'Étapes' }, { type: 'wifi', label: 'Wifi' }, { type: 'contact', label: 'Contact' }, { type: 'place', label: 'Lieu' },
  { type: 'faq', label: 'Questions' }, { type: 'button', label: 'Bouton' }, { type: 'hours', label: 'Horaires' },
]);

const PAGE_ICONS = Object.freeze([
  { value: 'home', label: 'Maison' }, { value: 'gate', label: 'Portail' }, { value: 'booklet', label: 'Livret' }, { value: 'bath', label: 'Bain' },
  { value: 'wifi', label: 'Wifi' }, { value: 'soliomap', label: 'Lieu' }, { value: 'shop', label: 'Boutique' }, { value: 'info', label: 'Information' },
  { value: 'alert', label: 'Attention' }, { value: 'contacts', label: 'Contacts' }, { value: 'clock', label: 'Horaires' },
]);

/** The scope the booklet's tables use for a place: a lodging is its property id, a bath is `-resourceId` (§4.1 « derived by the engine from (type, id) »). */
const scopeOf = (env) => env.scope;
const targetParams = (env) => (env.scope < 0 ? { resourceId: String(-env.scope) } : { propertyId: String(env.scope) });

/** « Publié le 6 nov. à 14 h 02, à jour. » — the booklet's state under the list. */
function versionLine(booklet) {
  const parts = [];
  if (!booklet.version) parts.push('Jamais publié : les clients voient un livret vide.');
  else {
    const when = new Intl.DateTimeFormat('fr-FR', {
      timeZone: 'Europe/Paris', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
    }).format(new Date(booklet.version.publishedAt));
    parts.push(booklet.upToDate ? `Publié le ${when}, à jour.` : `Publié le ${when} — des changements ne sont pas encore publiés.`);
  }
  if (booklet.untranslated) parts.push(`${booklet.untranslated} texte${booklet.untranslated > 1 ? 's' : ''} non traduit${booklet.untranslated > 1 ? 's' : ''}.`);
  return parts.join(' ');
}

const valueOf = (env) => {
  const booklet = env.deps.models.booklet().lodgingBooklet(scopeOf(env));
  return { ...booklet, versionLine: versionLine(booklet) };
};

/** `lodging:3` → the scope of that booklet, or null. */
function scopeOfTarget(env, key) {
  const target = env.bookletTargets().find((t) => t.key === key);
  return target ? target.scope : null;
}

const studio = (env) => env.deps.controllers.studio;
const pageId = (body) => String(body && body.pageId);

/** An operation that changes the list: the controller's answer plus the fresh value. */
const changing = (call) => async (def, env, body, req) => ({ ...(await call(def, env, body, req)), value: valueOf(env) });

module.exports = {
  type: 'bookletPages',
  saveable: false,
  BLOCK_TYPES,
  PAGE_ICONS,
  read: (def, env) => valueOf(env),
  async props(def, env) {
    const mode = env.scope < 0 ? 'place' : 'author';
    const targets = env.bookletTargets();
    const sold = mode === 'author' ? (await listFor(env)).filter((i) => i.sold).map((i) => ({ kind: i.kind, id: i.id, title: i.title })) : [];
    const library = mode === 'place'
      ? [...new Map(targets.filter((t) => t.scope > 0).flatMap((t) => env.deps.models.booklet().lodgingBooklet(t.scope).pages).map((p) => [p.id, p])).values()]
        .sort((a, b) => a.title.fr.localeCompare(b.title.fr, 'fr'))
      : [];
    return {
      mode,
      blockTypes: BLOCK_TYPES,
      pageIcons: PAGE_ICONS,
      targets,
      library,
      soldItems: sold,
      placeCategories: CATEGORIES.map((c) => ({ key: c.key, label: c.fr })),
      texts: {
        newPage: 'Nouvelle page',
        emptyPlace: 'Aucune page pour l’instant : le module « Infos pratiques » n’apparaît pas.',
        addExisting: 'Ajouter une page existante',
        remove: 'Retirer',
        publish: 'Publier',
        pick: 'Choisir une page pour la modifier.',
      },
    };
  },
  validate: () => ({ skip: true }),
  ops: {
    reorder: changing((def, env, body) => invokeOk(studio(env).writeBooklet, { params: targetParams(env), body: { pages: body && body.pages } })),
    publish: changing(async (def, env) => ({ versions: (await invokeOk(studio(env).publish, { params: targetParams(env), user: env.user })).versions })),
    search: (def, env, body) => invokeOk(studio(env).search, { params: targetParams(env), query: { q: body && body.q, lang: body && body.lang } }),
    pageRead: (def, env, body) => invokeOk(studio(env).readPage, { params: { id: pageId(body) } }).then((page) => ({ page })),
    pageCreate: changing(async (def, env, body) => ({ page: await invokeOk(studio(env).createPage, { params: targetParams(env), body })})),
    pageUpdate: changing(async (def, env, body) => {
      const { pageId: id, ...fields } = body || {};
      return { page: await invokeOk(studio(env).updatePage, { params: { id: String(id) }, body: fields }) };
    }),
    pageDelete: changing((def, env, body) => invokeOk(studio(env).deletePage, { params: { id: pageId(body) } })),
    share: changing(async (def, env, body) => {
      const scope = scopeOfTarget(env, body && body.target);
      const request = scope < 0 ? { resourceId: -scope } : { propertyId: scope };
      return { page: await invokeOk(studio(env).share, { params: { id: pageId(body) }, body: request }) };
    }),
    unshare: changing(async (def, env, body) => {
      const scope = scopeOfTarget(env, body && body.target);
      const params = scope < 0 ? { id: pageId(body), resourceId: String(-scope) } : { id: pageId(body), propertyId: String(scope) };
      return { page: await invokeOk(studio(env).unshare, { params }) };
    }),
    duplicate: changing(async (def, env, body) => ({
      page: await invokeOk(studio(env).duplicate, { params: { id: pageId(body) }, body: { toPropertyId: scopeOfTarget(env, body && body.target) } }),
    })),
    blockCreate: changing(async (def, env, body) => {
      const { pageId: id, ...block } = body || {};
      return { block: await invokeOk(studio(env).createBlock, { params: { id: String(id) }, body: block }) };
    }),
    blockUpdate: changing(async (def, env, body) => {
      const { blockId, ...patch } = body || {};
      return { block: await invokeOk(studio(env).updateBlock, { params: { id: String(blockId) }, body: patch }) };
    }),
    blockDelete: changing((def, env, body) => invokeOk(studio(env).deleteBlock, { params: { id: String(body && body.blockId) } })),
    blockOrder: changing(async (def, env, body) => ({ page: await invokeOk(studio(env).reorderBlocks, { params: { id: pageId(body) }, body: { blockIds: body && body.blockIds } }) })),
  },
};
