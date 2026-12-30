/**
 * The five preview models (specs/guest-app/guest-app-studio-subject-interface.md rules 19-22): what GuestFlow answers to the Studio for the draft of a screen — information,
 * never markup. The Studio draws them with the guest app's own components.
 *
 *   home      `{ kind, appName, brand, hero, eyebrow, greeting, card: { kind, …sample }, tiles: [{ key, label, icon, external }], tabs, activeTab, emptyLabel, caption }`
 *   page      `{ kind, eyebrow, page, nextTitle, tabs, activeTab, emptyLabel, hiddenNote, caption }`
 *   shop      `{ kind, title, categories: [{ name, items }], tabs, activeTab, emptyLabel, caption }`
 *   smartHome `{ kind, title, eyebrow, hero, data, tabs, activeTab, caption }`
 *   bedPlan   `{ kind, data, emptyLabel, tabs, activeTab, caption }` (`data`: `GET /beds` on the draft's plan, null when it has no bed)
 *
 * The tiles are the guests' tiles (rule 20): the very functions `/me` uses — `tileEntries` for a stay, `shownModules` for a session — on the draft's modules and the subject's facts.
 */

const bedPlanRules = require('../bedPlan');
const stayModules = require('../modules');
const bathModules = require('../bathModules');
const labels = require('../orderLabels');
const { countdownLabel, STATE_LABELS } = require('../controllers/bathSessionController');
const { mediaView } = require('../models/mediaModel');
const { StudioError, invoke } = require('./util');
const { listFor } = require('./fieldTypes/shopItems');

const GREETING = Object.freeze({ fr: 'Bonjour Marie', en: 'Hello Marie' });
const BRAND_SUB = Object.freeze({ stay: 'Mon séjour', session: 'Mon bain' });
const TAB_LABELS = Object.freeze({
  home: { fr: 'Accueil', en: 'Home' },
  smartHome: { fr: 'Domotique', en: 'Smart home' },
  booklet: { fr: 'Livret', en: 'Guide' },
  shop: { fr: 'Boutique', en: 'Shop' },
  orders: { fr: 'Ma note', en: 'My bill' },
  sessionOrders: { fr: 'Commandes', en: 'Orders' },
});
const CAPTIONS = Object.freeze({
  home: 'Ce que verront les clients après « Enregistrer ».',
  page: 'Le brouillon enregistré, avec les vrais composants de l’app.',
  shop: 'Ce que verront les clients après « Enregistrer ».',
  smartHome: 'Les vraies mesures, avec les réglages en cours.',
  bedPlan: 'Tous les couchages du plan, lits d’appoint compris. Rien n’est enregistré ici.',
});
const EMPTY = Object.freeze({
  tiles: (one) => ({ fr: `Aucune tuile sur l’accueil de ce ${one}.`, en: 'No tile on this home.' }),
  page: { fr: 'Aucune page choisie.', en: 'No page chosen.' },
  shop: { fr: 'Rien n’est encore vendu ici.', en: 'Nothing sold here yet.' },
  bedPlan: { fr: 'Sans couchage déclaré, le voyageur ne voit pas cette page.', en: 'With no bed declared, guests do not see this page.' },
});
const SHOP_TITLE = Object.freeze({ fr: 'La boutique', en: 'The shop' });
const OTHERS = Object.freeze({ fr: 'Autres', en: 'Others' });
const INCLUDED = Object.freeze({ fr: 'Inclus', en: 'Included' });

const langOf = (lang) => (lang === 'en' ? 'en' : 'fr');
const pick = (table, lang) => table[langOf(lang)];

/** The module catalogue and the tiles function that belong to a card kind: a stay's home or a session's. */
const catalogueOf = (kind) => (kind === 'session' ? bathModules : stayModules);

/** The tabs of the guest app for the modules a session shows (the gate tab needs a live key: never in a preview). */
function tabsOf(shownKeys, { session, lang }) {
  const has = (key) => shownKeys.includes(key);
  const tabs = [
    { key: 'home', icon: 'home', label: TAB_LABELS.home },
    has('home') && { key: 'smartHome', icon: 'smartHome', label: TAB_LABELS.smartHome },
    has('booklet') && { key: 'booklet', icon: 'booklet', label: TAB_LABELS.booklet },
    has('shop') && { key: 'shop', icon: 'shop', label: TAB_LABELS.shop },
    has('orders') && { key: 'orders', icon: 'orders', label: session ? TAB_LABELS.sessionOrders : TAB_LABELS.orders },
  ].filter(Boolean);
  return tabs.map(({ key, icon, label }) => ({ key, icon, label: pick(label, lang) }));
}

function createPreviewModels({
  models, settingsStore, resolver, controllers, appName,
}) {
  const heroOf = (mediaId) => {
    const media = mediaId ? models.media().get(mediaId) : null;
    if (!media) return { url: null };
    const view = mediaView(media, 'fr');
    return { url: view.sizes[800] || view.url };
  };
  const appNameOf = () => appName();

  /** The keys of the modules a guest of this place would be shown, from the draft's modules and the facts. */
  function shownKeys(frame, modules, facts) {
    const kind = frame.subject.card.kind;
    if (kind === 'session') return bathModules.shownModules(modules, facts, 'session', 'fr').map((m) => m.key);
    return stayModules.shownModules(modules, facts, 'stay', 'fr').map((m) => m.key);
  }

  /** rule 29 — a session card is worded here, with the very functions the app's `/session` uses; the provider only says the facts (`{ date, start, end, state, countdownSeconds, … }`). An older provider that already sends its words (no `date`) is passed through unchanged, so the two plugins can be updated one at a time. */
  function sessionCardOf(sample, lang) {
    if (sample.date === undefined) return sample;
    const {
      date, start, end, state, countdownSeconds, ...rest
    } = sample;
    const words = STATE_LABELS[lang] || STATE_LABELS.fr;
    return {
      ...rest,
      dayLabel: labels.dayLabel(date, lang),
      timeLabel: `${labels.timeLabel(start, lang)}–${labels.timeLabel(end, lang)}`,
      state,
      stateLabel: words[state],
      countdown: { label: countdownLabel(countdownSeconds, lang), seconds: countdownSeconds },
    };
  }

  /** rules 19-22 — the home of the place on the draft's `effective` values. */
  function home(frame, effective, lang) {
    const { card } = frame.subject;
    const facts = frame.factsFor(effective);
    const modules = effective.modules ?? null;
    const lingo = langOf(lang);
    const tiles = card.kind === 'session'
      ? bathModules.tilesOf(bathModules.shownModules(modules, facts, 'session', lingo))
      : stayModules.tileEntries(modules, facts, 'stay', lingo, null);
    const catalogue = catalogueOf(card.kind);
    const keys = shownKeys(frame, modules, facts);
    return {
      kind: 'home',
      appName: appNameOf(),
      brand: { title: appNameOf(), sub: BRAND_SUB[card.kind] },
      hero: heroOf(effective.heroMediaId),
      eyebrow: frame.name,
      greeting: GREETING[lingo],
      card: { kind: card.kind, ...(card.kind === 'session' ? sessionCardOf(card.sample(frame.id, lingo), lingo) : card.sample(frame.id, lingo)) },
      tiles: tiles.map(({ key, label }) => ({
        key, label, icon: catalogue.MODULES.find((m) => m.key === key).icon, external: key === 'gate' || (key === 'soliomap' && !['1', 1, true].includes(settingsStore().get('soliomapEmbed'))),
      })),
      tabs: tabsOf(keys, { session: card.kind === 'session', lang: lingo }),
      activeTab: 'home',
      emptyLabel: pick(EMPTY.tiles(frame.subject.label.one), lingo),
      caption: CAPTIONS.home,
    };
  }

  /** The tabs of a screen that is not the home: the saved modules decide which ones a guest has. */
  const savedTabs = (frame, lang) => {
    const stored = frame.stored;
    return tabsOf(shownKeys(frame, stored.modules ?? null, frame.factsFor(stored)), { session: frame.subject.card.kind === 'session', lang: langOf(lang) });
  };

  /** rule 19 `page` — the booklet's draft as the place's guests read it, the page the Studio points at (`focus.pageId`, else the first). */
  async function page(frame, focus, lang) {
    const lodging = frame.placeRecord();
    const booklet = models.booklet().lodgingBooklet(frame.scope);
    const current = focus && focus.pageId ? booklet.pages.find((p) => p.id === Number(focus.pageId)) || null : null;
    const shown = current || booklet.pages[0] || null;
    const { pages: resolved } = await resolver.resolve({ lodging, mode: 'stay', lang: langOf(lang), draft: true });
    const at = shown ? resolved.findIndex((p) => p.slug === shown.slug) : -1;
    return {
      kind: 'page',
      eyebrow: frame.name,
      page: at >= 0 ? resolved[at] : null,
      nextTitle: at >= 0 && resolved[at + 1] ? resolved[at + 1].title : null,
      tabs: savedTabs(frame, lang),
      activeTab: 'booklet',
      emptyLabel: pick(EMPTY.page, lang),
      hiddenNote: current && at < 0 ? 'Cette page est en brouillon dans ce livret : la montrer pour la voir ici.' : null,
      caption: CAPTIONS.page,
    };
  }

  /** rule 19 `shop` — the articles sold here, grouped by their GuestFlow category, with the draft's presentation. */
  async function shop(frame, draftItems, lang) {
    const lingo = langOf(lang);
    const listed = await listFor(frame);
    const byKey = new Map((draftItems || []).map((d) => [`${d.kind}:${Number(d.id)}`, d]));
    const groups = new Map();
    listed.map((item) => ({ ...item, ...(byKey.get(`${item.kind}:${item.id}`) || {}) })).filter((item) => item.sold).forEach((item) => {
      const name = item.category || OTHERS[lingo];
      if (!groups.has(name)) groups.set(name, []);
      const photo = item.mediaId ? models.media().get(item.mediaId) : null;
      const out = Boolean(item.stock && (item.stock.soldOut || (item.stock.tracked && item.stock.out)));
      groups.get(name).push({
        kind: item.kind,
        id: item.id,
        title: item.title,
        priceLabel: item.price === 0 ? INCLUDED[lingo] : item.priceLabel,
        priceUnitLabel: item.price === 0 ? null : item.priceUnitLabel,
        included: item.price === 0,
        imageUrl: photo ? (mediaView(photo, 'fr').sizes[400] || mediaView(photo, 'fr').url) : null,
        needsStaff: item.needsStaff,
        soldOut: out,
        ...(out ? { stock: { soldOut: true, left: 0, leftLabel: null } } : {}),
      });
    });
    return {
      kind: 'shop',
      title: SHOP_TITLE[lingo],
      categories: [...groups.entries()].map(([name, items]) => ({ name, items })),
      tabs: savedTabs(frame, lang),
      activeTab: 'shop',
      emptyLabel: pick(EMPTY.shop, lingo),
      caption: CAPTIONS.shop,
    };
  }

  /** rule 19 `smartHome` — today's server payload on the draft's blocks; a refused draft is refused as the save would be. */
  async function smartHome(frame, blocks, lang) {
    const request = { params: { propertyId: String(frame.id) }, query: { lang: langOf(lang) }, body: blocks ? { blocks } : {} };
    const { status, body } = await invoke(controllers.home.studioPreview, request);
    if (status === 422) throw new StudioError(422, { message: body.error, errors: body.errors });
    if (status >= 400) throw new StudioError(status, { message: body.error || 'Aperçu impossible.' });
    return {
      kind: 'smartHome',
      title: pick(TAB_LABELS.smartHome, lang),
      eyebrow: frame.name,
      hero: heroOf(frame.stored.heroMediaId),
      data: body,
      tabs: savedTabs(frame, lang),
      activeTab: 'smartHome',
      caption: CAPTIONS.smartHome,
    };
  }

  /** guest-app-party-and-beds rule 39 — the guest's « Couchages » page on the draft's plan, for as many travellers as it has places and cots. */
  function bedPlan(frame, effective, lang) {
    const draft = effective.bedPlan;
    let data = null;
    if (bedPlanRules.hasBeds(draft)) {
      // Ids by position: a new item gets a random one at each validation, which would redraw the preview at every keystroke.
      const plan = {
        floors: draft.floors.map((f, fi) => ({
          ...f, id: `f${fi}`, rooms: f.rooms.map((r, ri) => ({ ...r, id: `f${fi}-r${ri}`, beds: r.beds.map((b, bi) => ({ ...b, id: `f${fi}-r${ri}-b${bi}` })) })),
        })),
      };
      const travellers = bedPlanRules.bedsOf(plan).reduce((a, b) => a + b.places, 0);
      const cots = bedPlanRules.roomsOf(plan).reduce((a, r) => a + r.cots, 0);
      data = {
        floors: bedPlanRules.floorsView(plan),
        travellers,
        babies: cots,
        babyBeds: cots,
        cotsToPlace: cots,
        cotsSurplusSentence: null,
        assignment: null,
        planChanged: false,
        suggestion: bedPlanRules.suggest(plan, travellers, cots),
        doubleHoldsOne: bedPlanRules.doubleHoldsOne(travellers),
        frozen: false,
        frozenSentence: null,
        deadline: null,
        hint: '',
      };
    }
    return {
      kind: 'bedPlan', data, emptyLabel: pick(EMPTY.bedPlan, lang), tabs: savedTabs(frame, lang), activeTab: 'home', caption: CAPTIONS.bedPlan,
    };
  }

  return {
    bedPlan, home, page, shop, smartHome,
  };
}

module.exports = { createPreviewModels, tabsOf };
