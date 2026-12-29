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
const { uploadVideoOp } = require('./media');

const BLOCK_TYPES = Object.freeze([
  { type: 'text', label: 'Texte' }, { type: 'image', label: 'Image' }, { type: 'gallery', label: 'Galerie' }, { type: 'callout', label: 'Encadré' },
  { type: 'steps', label: 'Étapes' }, { type: 'wifi', label: 'Wifi' }, { type: 'contact', label: 'Contact' }, { type: 'place', label: 'Lieu' },
  { type: 'faq', label: 'Questions' }, { type: 'button', label: 'Bouton' }, { type: 'hours', label: 'Horaires' },
  { type: 'portraits', label: 'Portraits' }, { type: 'timeline', label: 'Chronologie' }, { type: 'beforeAfter', label: 'Avant / après' }, { type: 'video', label: 'Vidéo' },
]);

const PAGE_ICONS = Object.freeze([
  { value: 'home', label: 'Maison' }, { value: 'gate', label: 'Portail' }, { value: 'booklet', label: 'Livret' }, { value: 'bath', label: 'Bain' },
  { value: 'wifi', label: 'Wifi' }, { value: 'soliomap', label: 'Lieu' }, { value: 'shop', label: 'Boutique' }, { value: 'info', label: 'Information' },
  { value: 'alert', label: 'Attention' }, { value: 'contacts', label: 'Contacts' }, { value: 'clock', label: 'Horaires' },
]);

/** The scope the booklet's tables use for a place: a lodging is its property id, a bath is `-resourceId` (§4.1 « derived by the engine from (type, id) »). */
const scopeOf = (frame) => frame.scope;
const targetParams = (frame) => (frame.scope < 0 ? { resourceId: String(-frame.scope) } : { propertyId: String(frame.scope) });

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

const valueOf = (frame) => {
  const booklet = frame.deps.models.booklet().lodgingBooklet(scopeOf(frame));
  return { ...booklet, versionLine: versionLine(booklet) };
};

/** `lodging:3` → the scope of that booklet, or null. */
function scopeOfTarget(frame, key) {
  const target = frame.bookletTargets().find((t) => t.key === key);
  return target ? target.scope : null;
}

const studio = (frame) => frame.deps.controllers.studio;
const pageId = (body) => String(body && body.pageId);

/** An operation that changes the list: the controller's answer plus the fresh value. */
const changing = (call) => async (def, frame, body, req) => ({ ...(await call(def, frame, body, req)), value: valueOf(frame) });

module.exports = {
  type: 'bookletPages',
  saveable: false,
  BLOCK_TYPES,
  PAGE_ICONS,
  read: (def, frame) => valueOf(frame),
  async props(def, frame) {
    const mode = frame.scope < 0 ? 'place' : 'author';
    const targets = frame.bookletTargets();
    const sold = mode === 'author' ? (await listFor(frame)).filter((i) => i.sold).map((i) => ({ kind: i.kind, id: i.id, title: i.title })) : [];
    const library = mode === 'place'
      ? [...new Map(targets.filter((t) => t.scope > 0).flatMap((t) => frame.deps.models.booklet().lodgingBooklet(t.scope).pages).map((p) => [p.id, p])).values()]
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
        listTitle: 'Livret de {name}',
        newPage: 'Nouvelle page',
        emptyList: 'Aucune page pour l’instant.',
        emptyPlace: 'Aucune page pour l’instant : le module « Livret » n’apparaît pas.',
        addExisting: 'Ajouter une page existante',
        pickExisting: 'Choisir une page…',
        remove: 'Retirer',
        publish: 'Publier',
        pick: 'Choisir une page pour la modifier.',
        published: 'Publiée',
        draft: 'Brouillon',
        sharedWith: 'Partagée avec {names}',
        placeholder: 'Page provisoire',
        hide: 'Retirer « {title} » du livret de {name}',
        show: 'Montrer « {title} » dans le livret de {name}',
        visibleIn: '« {title} » visible dans le livret de {name}',
        moveUp: 'Monter {title}',
        moveDown: 'Descendre {title}',
        displayLabel: 'Afficher {title}',
        notPublishedYet: 'Jamais publié : rien n’est visible des clients.',
        publishedUpToDate: 'Publié : les clients voient ces pages.',
        publishedStale: 'Des changements ne sont pas encore publiés.',
        publishedDone: 'Livret de {name} publié.',
        newPageDialog: {
          title: 'Nouvelle page', submit: 'Créer la page', titleLabel: 'Titre', slugLabel: 'Adresse de la page', slugHelp: 'Lettres minuscules, chiffres et tirets.', titleMax: 120, slugMax: 60,
        },
        editor: {
          untitled: 'Page sans titre',
          placeholderAlert: 'Page provisoire : son contenu est à remplacer par celui du livret.',
          sharedAlert: 'Page partagée : un enregistrement ici modifie aussi le livret de {names}.',
          titleFr: 'Titre',
          titleEn: 'Title (English)',
          untranslated: 'Non traduit : les clients anglophones liront le français.',
          slug: 'Adresse de la page',
          slugHelp: '…/livret/{slug}',
          icon: 'Icône',
          noIcon: 'Aucune',
          cover: 'Couverture',
          coverRatio: '3:2',
          saved: 'Brouillon enregistré.',
          savedShared: 'Brouillon enregistré, aussi pour {names}.',
          publishShared: 'Publier ({n} logements)',
          publishedShared: 'Publié : {names}.',
          saveFirst: 'Enregistrer d’abord le brouillon pour partager ou dupliquer.',
          saveFirstPublish: 'Enregistrer d’abord le brouillon',
          sharedLabel: 'Partagée avec {name}',
          draftBadge: 'Brouillon',
          publishedBadge: 'Publiée',
          unshare: 'Ne plus partager avec {name}',
          share: 'Partager avec {name}',
          duplicate: 'Dupliquer vers…',
          thisBooklet: ' (ce livret)',
          shared: 'Page partagée avec {name}.',
          unshared: 'La page n’est plus dans le livret de {name}.',
          duplicated: 'Copie indépendante créée dans le livret de {name}.',
          deletePage: 'Supprimer la page',
          noBlocks: 'Cette page n’a pas encore de bloc.',
          removeBlock: 'Retirer ce bloc',
          blockLabel: 'Bloc {n} : {type}',
          paletteTitle: 'Ajouter un bloc',
          restrictionLabel: 'Pour',
          restrictionAll: 'Tous les logements de la page',
          restrictionBoth: 'Les deux logements',
          restrictionOnly: 'Seulement {name}',
          restrictedTo: ' · seulement pour {names}',
          confirmDelete: {
            title: 'Supprimer cette page ?',
            messageShared: '« {title} » disparaît du livret de {names}. Ses blocs sont supprimés.',
            message: '« {title} » et ses blocs sont supprimés. Le livret déjà publié la garde jusqu’à la prochaine publication.',
            confirmLabel: 'Supprimer',
          },
        },
      },
    };
  },
  validate: () => ({ skip: true }),
  ops: {
    uploadVideo: uploadVideoOp,
    reorder: changing((def, frame, body) => invokeOk(studio(frame).writeBooklet, { params: targetParams(frame), body: { pages: body && body.pages } })),
    publish: changing(async (def, frame) => ({ versions: (await invokeOk(studio(frame).publish, { params: targetParams(frame), user: frame.user })).versions })),
    search: (def, frame, body) => invokeOk(studio(frame).search, { params: targetParams(frame), query: { q: body && body.q, lang: body && body.lang } }),
    pageRead: (def, frame, body) => invokeOk(studio(frame).readPage, { params: { id: pageId(body) } }).then((page) => ({ page })),
    pageCreate: changing(async (def, frame, body) => ({ page: await invokeOk(studio(frame).createPage, { params: targetParams(frame), body })})),
    pageUpdate: changing(async (def, frame, body) => {
      const { pageId: id, ...fields } = body || {};
      return { page: await invokeOk(studio(frame).updatePage, { params: { id: String(id) }, body: fields }) };
    }),
    pageDelete: changing((def, frame, body) => invokeOk(studio(frame).deletePage, { params: { id: pageId(body) } })),
    share: changing(async (def, frame, body) => {
      const scope = scopeOfTarget(frame, body && body.target);
      const request = scope < 0 ? { resourceId: -scope } : { propertyId: scope };
      return { page: await invokeOk(studio(frame).share, { params: { id: pageId(body) }, body: request }) };
    }),
    unshare: changing(async (def, frame, body) => {
      const scope = scopeOfTarget(frame, body && body.target);
      const params = scope < 0 ? { id: pageId(body), resourceId: String(-scope) } : { id: pageId(body), propertyId: String(scope) };
      return { page: await invokeOk(studio(frame).unshare, { params }) };
    }),
    duplicate: changing(async (def, frame, body) => ({
      page: await invokeOk(studio(frame).duplicate, { params: { id: pageId(body) }, body: { toPropertyId: scopeOfTarget(frame, body && body.target) } }),
    })),
    blockCreate: changing(async (def, frame, body) => {
      const { pageId: id, ...block } = body || {};
      return { block: await invokeOk(studio(frame).createBlock, { params: { id: String(id) }, body: block }) };
    }),
    blockUpdate: changing(async (def, frame, body) => {
      const { blockId, ...patch } = body || {};
      return { block: await invokeOk(studio(frame).updateBlock, { params: { id: String(blockId) }, body: patch }) };
    }),
    blockDelete: changing((def, frame, body) => invokeOk(studio(frame).deleteBlock, { params: { id: String(body && body.blockId) } })),
    blockOrder: changing(async (def, frame, body) => ({ page: await invokeOk(studio(frame).reorderBlocks, { params: { id: pageId(body) }, body: { blockIds: body && body.blockIds } }) })),
  },
};
