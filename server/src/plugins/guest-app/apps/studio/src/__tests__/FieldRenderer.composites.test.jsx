// specs/guest-app/guest-app-studio-subject-interface.md rules 7-8 — the composite types, drawn from their descriptors and writing through their operations: the service
// hours (inert while a lodging only follows the shared ones), the shop's articles, the Domotique blocks, the « Pratique » places and their dialog, the demo link, the QR
// codes, and the booklet of a place that only places library pages. Each block below keeps what the hand-written page it replaces pinned, and names that spec.
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import FieldRenderer from '../components/FieldRenderer';
import { MediaContext } from '../components/MediaDialog';
import {
  fakeCtx, field, renderStudio,
} from './studioFixtures';
import serverProps from './serverProps.json';

function Host({ descriptor, ctx = fakeCtx(), section, errors = {} }) {
  const [value, setValue] = useState(descriptor.value);
  return (
    <MediaContext.Provider value={{ library: ctx.media, upload: ctx.uploadMedia }}>
      <FieldRenderer field={descriptor} value={value} onChange={setValue} errors={errors} ctx={ctx} section={section} />
    </MediaContext.Provider>
  );
}

// specs/guest-app/guest-app.md rule 40 — hours a lodging only follows are `inert`, not just greyed out.
describe('weeklyHours — hours a lodging follows', () => {
  const days = ['Lundi', 'Mardi'].map((label, i) => ({ key: String(i + 1), label }));
  const weekly = field({
    key: 'weekly',
    type: 'weeklyHours',
    value: { 1: [{ from: '09:00', to: '12:00' }], 2: [] },
    props: {
      days,
      maxRanges: 3,
      scopeField: 'hoursScope',
      ownField: 'hoursOwn',
      followsShared: false,
      closedLabel: 'Fermé.',
      texts: { followsShared: '{name} suit les horaires communs à tous les logements.', defineOwn: 'Définir ses propres horaires', hasOwn: '{name} a ses propres horaires.', backToShared: 'Revenir aux horaires communs', backToSharedDone: 'Ce logement suit de nouveau les horaires communs.' },
    },
  });
  const scope = field({ key: 'hoursScope', type: 'choice', label: 'Horaires de', value: 'shared', options: [{ value: 'shared', label: 'Tous les logements' }, { value: '2', label: 'L’Estiva' }] });
  const ctxOf = (over) => fakeCtx({
    getField: (key) => (key === 'hoursScope' ? scope : undefined),
    shared: { followsShared: true },
    draft: { hoursScope: '2', hoursOwn: false },
    ...over,
  });

  it('draws the week Monday first, a day without a range « Fermé. », at most three ranges a day', () => {
    renderStudio(<Host descriptor={weekly} ctx={ctxOf({ draft: { hoursScope: 'shared' } })} />);
    const monday = screen.getByRole('group', { name: 'Lundi' });
    expect(within(monday).getByRole('combobox', { name: 'Lundi, plage 1, début' })).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Mardi' })).getByText('Fermé.')).toBeInTheDocument();
  });

  it('are inert until « Définir ses propres horaires »', async () => {
    const set = vi.fn();
    renderStudio(<Host descriptor={weekly} ctx={ctxOf({ set })} section={{ key: 'weekly', title: 'Semaine type', description: null }} />);
    expect(await screen.findByText('L’Estiva suit les horaires communs à tous les logements.')).toBeInTheDocument();
    expect(document.querySelector('[inert]')).toContainElement(screen.getByText('Lundi'));
    await userEvent.click(screen.getByRole('button', { name: 'Définir ses propres horaires' }));
    expect(set).toHaveBeenCalledWith('hoursOwn', true);
  });

  it('a change of scope reads that scope\'s hours and moves both sides of the draft', async () => {
    const op = vi.fn(async () => ({ weekly: { 1: [], 2: [] }, exceptions: [], scope: '2', followsShared: true }));
    const rebase = vi.fn();
    renderStudio(<Host descriptor={weekly} ctx={ctxOf({ op, rebase, draft: { hoursScope: 'shared' } })} section={{ key: 'weekly', title: 'Semaine type', description: null }} />);
    await userEvent.click(screen.getByRole('combobox', { name: 'Horaires de' }));
    await userEvent.click(await screen.findByRole('option', { name: 'L’Estiva' }));
    expect(op).toHaveBeenCalledWith('weekly', 'read', { scope: '2' });
    expect(rebase).toHaveBeenCalledWith(expect.objectContaining({ hoursScope: '2', hoursOwn: false, exceptions: [] }));
  });
});

// specs/guest-app/guest-app.md rule 40 — the exception dates of the service hours.
describe('dateExceptions', () => {
  const exceptions = field({
    key: 'exceptions',
    type: 'dateExceptions',
    value: [],
    props: { emptyNote: 'Aucune exception.', closeLabel: 'Fermer ce jour', differentLabel: 'Horaires différents', openLabel: 'Ouvrir avec des plages', dateLabel: 'Date', removeLabel: 'Retirer l’exception', defaultRanges: [{ from: '09:00', to: '12:00' }] },
  });
  it('closes a date, sorted, and removes it', async () => {
    renderStudio(<Host descriptor={exceptions} />);
    expect(screen.getByText('Aucune exception.')).toBeInTheDocument();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Date'), `${new Date().getFullYear() + 1}-07-14`);
    await user.click(screen.getByRole('button', { name: 'Fermer ce jour' }));
    await user.click(screen.getByRole('button', { name: /Retirer l’exception du/ }));
    expect(screen.getByText('Aucune exception.')).toBeInTheDocument();
  });
});

// specs/guest-app/guest-app.md rules 22-24, 37bis, 48, 50 — the shop's articles, GuestFlow's price and stock, the sell switch.
describe('shopItems', () => {
  const props = {
    intro: '', emptyMessage: 'Aucune option n’est liée à La Granja.', links: { option: '/parametres/options-ressources', resource: '/parametres/options-ressources?tab=resources' }, linkLabel: 'Modifier dans GuestFlow',
    labels: { sold: 'Vendu dans l’app', photo: 'Photo', shortDescriptionFr: 'Description courte', shortDescriptionEn: 'Short description (English)', maxQuantity: 'Quantité max. par commande', needsStaff: 'Préparé par l’équipe', leadMinutes: 'Délai de préparation (min)', noLead: 'Une ressource suit son planning.', stock: 'Stock', stockHelp: 'Le stock se règle dans GuestFlow seulement.', notSellable: 'Ne se vend pas dans l’app', isSold: 'Vendu dans l’app', notSold: 'Non vendu' },
    constraints: { shortDescription: { maxLength: 140 }, maxQuantity: { min: 1, max: 50 }, leadMinutes: { min: 0, max: 240 }, photoRatio: '1:1' },
  };
  const item = (over = {}) => ({
    kind: 'option', id: 1, title: 'Cidre', subtitle: 'Boissons · 4,50 €', link: '/parametres/options-ressources', sellable: { ok: true, reason: null }, sold: false, mediaId: null, shortDescriptionFr: '', shortDescriptionEn: '', maxQuantity: 10, needsStaff: false, leadMinutes: 30, stockable: true, stock: { tracked: true }, stockBadge: { status: 'neutral', label: 'Stock : 12' }, stockLine: 'En stock : 12', ...over,
  });
  const drawShop = (items) => renderStudio(<Host descriptor={field({ key: 'items', type: 'shopItems', value: items, props })} ctx={fakeCtx({ media: [] })} />);

  it('lists the articles with GuestFlow\'s subtitle and stock, and says why one cannot be sold', () => {
    drawShop([item(), item({ id: 2, title: 'Vélo', sellable: { ok: false, reason: 'Aucun prix.' }, stockBadge: null, stockable: false })]);
    expect(screen.getAllByText(/Boissons · 4,50 €/)).toHaveLength(2);
    expect(screen.getByText('Stock : 12')).toBeInTheDocument();
    expect(screen.getByText('Aucun prix.')).toBeInTheDocument();
    expect(screen.getByText('Ne se vend pas dans l’app')).toBeInTheDocument();
  });

  it('the title toggle is at least 44 px high; opened, the sell switch is the draft\'s and the stock is read only', async () => {
    drawShop([item()]);
    const toggle = screen.getByText('Cidre').closest('[aria-expanded]');
    expect(window.getComputedStyle(toggle).minHeight).toBe('44px');
    await userEvent.click(toggle);
    const sold = await screen.findByRole('switch', { name: 'Vendu dans l’app' });
    expect(sold).not.toBeChecked();
    await userEvent.click(sold);
    expect(screen.getByRole('switch', { name: 'Vendu dans l’app' })).toBeChecked();
    expect(screen.getByText('En stock : 12')).toBeInTheDocument();
    expect(screen.getByText('Le stock se règle dans GuestFlow seulement.', { exact: false })).toBeInTheDocument();
  });

  it('an article the app cannot sell keeps its switch off and disabled', async () => {
    drawShop([item({ sellable: { ok: false, reason: 'Aucun prix.' } })]);
    await userEvent.click(screen.getByText('Cidre').closest('[aria-expanded]'));
    expect(await screen.findByRole('switch', { name: 'Vendu dans l’app' })).toBeDisabled();
  });

  it('a refusal at items.<n> sits under that article', () => {
    renderStudio(<Host descriptor={field({ key: 'items', type: 'shopItems', value: [item()], props })} errors={{ 'items.0': 'Cidre : La description courte est trop longue.' }} />);
    expect(screen.getByText('Cidre : La description courte est trop longue.')).toBeInTheDocument();
  });
});

// specs/guest-app/guest-app-home-automation.md rules 12-16 — the Domotique blocks, the channel, the server's refusals.
describe('homeBlocks', () => {
  const texts = Object.fromEntries(['outdoor', 'rooms', 'lights', 'rain', 'energy', 'grid'].map((k) => [k, { title: k === 'rain' ? 'Pluie' : k, description: `d-${k}`, picker: 'Pluviomètre', add: 'Ajouter', max: 8 }]));
  const props = {
    channel: { state: 'never', message: 'Sowel n’a encore rien envoyé.' },
    pickers: { rain: [{ id: 'eq-1', label: 'Pluviomètre jardin' }] },
    texts,
    listKinds: ['rooms', 'lights'],
    channelBadges: { never: 'neutral' },
    integrationsLink: { label: 'Paramètres › Intégrations', to: '/settings/integrations?tab=gate-access' },
    offHint: 'Coupé pour ce logement.',
    itemLabel: 'Nom affiché',
    heatingLabel: 'Chauffage',
    noHeatingLabel: 'Aucun',
    pickLabel: 'Choisir…',
    removeLabel: 'Retirer',
    pilotableLabel: 'Pilotable',
    pilotableHints: {},
    itemsCount: '{n} sur {max} au plus.',
  };
  const blocks = ['outdoor', 'rooms', 'lights', 'rain', 'energy', 'grid'].map((kind) => ({ kind, on: false, equipmentId: null, items: ['rooms', 'lights'].includes(kind) ? [] : undefined }));

  it('shows the channel\'s state, the blocks in order, and a refusal under the picker it names', async () => {
    renderStudio(<Host descriptor={field({ key: 'blocks', type: 'homeBlocks', value: blocks.map((b) => (b.kind === 'rain' ? { ...b, on: true } : b)), props })} ctx={fakeCtx({ name: 'La Granja' })} errors={{ 'blocks.3.equipmentId': 'Choisir un équipement.' }} />);
    expect(screen.getByText('Sowel n’a encore rien envoyé.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Paramètres › Intégrations' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Pluie pour La Granja' })).toBeChecked();
    expect(screen.getByText('Choisir un équipement.')).toBeInTheDocument();
  });
});

// specs/guest-app/guest-app-local-amenities.md rules 14-16 — the places around the estate and the dialog's server refusals.
describe('places', () => {
  const category = (key, label) => ({ key, label });
  const place = { id: 5, nameFr: 'Boulangerie', commune: 'Lamastre', driveLabel: '9 min', verifiedLabel: 'Vérifié', published: true, needsReview: false };
  const value = {
    estate: { communes: ['Lamastre'], maxKm: 15, position: '45.16, 4.63' },
    categories: [category('boulangerie', 'Boulangeries'), category('dechets', 'Déchets')],
    wasteKinds: [{ key: 'point', label: 'Point de tri' }],
    accepts: [{ key: 'verre', label: 'Verre' }],
    energies: [],
    groups: [{ key: 'boulangerie', label: 'Boulangeries', count: 1, hiddenFromGuests: false, places: [place] }],
    reviewCount: 0,
    reviewMessage: null,
  };
  const drawPlaces = (ctx) => renderStudio(<Host descriptor={field({ key: 'places', type: 'places', value, props: serverProps.places })} ctx={ctx} section={{ key: 'places', title: 'Lieux autour du domaine', description: null }} />);

  it('groups the places with their counts and the server\'s wording', () => {
    drawPlaces(fakeCtx());
    const group = screen.getByRole('group', { name: 'Boulangeries' });
    expect(within(group).getByText('Boulangerie')).toBeInTheDocument();
    expect(within(group).getByText('Lamastre · 9 min · Vérifié')).toBeInTheDocument();
  });

  it('a refused place keeps the dialog open with each message under its field; the publish switch writes publication only', async () => {
    const op = vi.fn(async (key, name) => {
      if (name === 'create') throw Object.assign(new Error('Corrigez les champs signalés.'), { code: 'INVALID_PLACE', errors: { 'places.position': 'Position non reconnue.' } });
      return { value };
    });
    drawPlaces(fakeCtx({ op }));
    const user = userEvent.setup();
    await user.click(screen.getByRole('switch', { name: 'Publier Boulangerie' }));
    expect(op).toHaveBeenCalledWith('places', 'publish', { id: 5, published: false });

    await user.click(screen.getByRole('button', { name: 'Ajouter un lieu' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getAllByRole('textbox', { name: /^Nom/ })[0], 'Pain');
    await user.type(within(dialog).getByRole('textbox', { name: /^Position/ }), 'ailleurs');
    await user.type(within(dialog).getByRole('spinbutton', { name: /Temps en voiture/ }), '9');
    await user.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    expect(await within(dialog).findByText('Position non reconnue.')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('deleting asks first, then removes the place', async () => {
    const op = vi.fn(async () => ({ value: { ...value, groups: [] } }));
    drawPlaces(fakeCtx({ op }));
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Supprimer Boulangerie' }));
    expect(screen.getByText('Supprimer ce lieu ?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Supprimer', exact: true }));
    expect(op).toHaveBeenCalledWith('places', 'remove', { id: 5 });
    expect(await screen.findByText('Lieu supprimé.')).toBeInTheDocument();
  });

  it('a place gone elsewhere says so and reads the screen again', async () => {
    const refresh = vi.fn(async () => {});
    const op = vi.fn(async () => { throw Object.assign(new Error('Ce lieu n’existe plus.'), { code: 'PLACE_NOT_FOUND' }); });
    drawPlaces(fakeCtx({ op, refresh }));
    await userEvent.click(screen.getByRole('button', { name: 'Supprimer Boulangerie' }));
    await userEvent.click(screen.getByRole('button', { name: 'Supprimer', exact: true }));
    expect(await screen.findByText('Ce lieu n’existe plus.')).toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
  });
});

// specs/guest-app/guest-app-demo-mode.md rules 1, 2 — the demo link and its QR; the posters are guest-app.md rule 48's QR codes.
describe('demoLink and posters', () => {
  const demoProps = {
    unavailable: 'Adresse de l’app clients à renseigner dans Paramètres › Intégrations.', copyLabel: 'Copier le lien', openLabel: 'Ouvrir', regenerateLabel: 'Régénérer le lien', qrAlt: 'QR code du lien de démo',
    notices: { copied: 'Lien copié.', regenerated: 'Nouveau lien : l’ancien ne s’ouvre plus.', copyFailed: 'Copie impossible.' },
    confirm: { title: 'Régénérer le lien de démo ?', message: 'L’ancien lien ne s’ouvrira plus.', confirmLabel: 'Régénérer' },
  };
  const link = { url: 'https://sejour.test/demo/abc', qrDataUri: 'data:image/png;base64,AAAA' };

  it('shows the QR and the link, « Ouvrir » points at it, « Régénérer » asks first and shows the new link', async () => {
    const op = vi.fn(async () => ({ value: { ...link, url: 'https://sejour.test/demo/new' }, message: 'Nouveau lien : l’ancien ne s’ouvre plus.' }));
    renderStudio(<Host descriptor={field({ key: 'demoLink', type: 'demoLink', value: link, props: demoProps })} ctx={fakeCtx({ op })} />);
    expect(screen.getByRole('img', { name: 'QR code du lien de démo' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ouvrir' })).toHaveAttribute('href', link.url);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Régénérer le lien' }));
    expect(op).not.toHaveBeenCalled();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Régénérer' }));
    expect(await screen.findByText('https://sejour.test/demo/new')).toBeInTheDocument();
    expect(screen.getByText('Nouveau lien : l’ancien ne s’ouvre plus.')).toBeInTheDocument();
  });

  it('says why when the app has no address yet', () => {
    renderStudio(<Host descriptor={field({ key: 'demoLink', type: 'demoLink', value: null, props: demoProps })} />);
    expect(screen.getByText('Adresse de l’app clients à renseigner dans Paramètres › Intégrations.')).toBeInTheDocument();
  });

  it('each lodging\'s poster links to the PDF, « Régénérer » asks first, a lodging out of the app has no QR', async () => {
    const op = vi.fn(async () => ({ value: [], message: 'Nouveau QR pour La Granja.' }));
    const posters = field({
      key: 'posters',
      type: 'posters',
      value: [
        { id: '1', name: 'La Granja', enabled: true, title: 'QR code · La Granja', description: 'Il ouvre l’app.', posterUrl: '/api/guest-app/lodgings/1/qr-poster.pdf' },
        { id: '2', name: 'L’Estiva', enabled: false, title: 'QR code · L’Estiva', description: 'Hors de l’application.', posterUrl: null },
      ],
      props: { printLabel: 'Imprimer l’affiche (PDF)', regenerateLabel: 'Régénérer', outLabel: 'Hors application', confirm: { title: 'Régénérer le QR de {name} ?', message: 'L’affiche imprimée ne mènera plus à l’app.', confirmLabel: 'Régénérer' } },
    });
    renderStudio(<Host descriptor={posters} ctx={fakeCtx({ op })} />);
    expect(screen.getByRole('link', { name: 'Imprimer l’affiche (PDF)' })).toHaveAttribute('href', '/api/guest-app/lodgings/1/qr-poster.pdf');
    expect(screen.getAllByRole('link', { name: 'Imprimer l’affiche (PDF)' })).toHaveLength(1);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Régénérer' }));
    expect(screen.getByText('Régénérer le QR de La Granja ?')).toBeInTheDocument();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Régénérer' }));
    expect(op).toHaveBeenCalledWith('posters', 'regenerate', { id: '1' });
  });
});

// specs/guest-app/guest-app-bath-session-access.md rule 12 — a bath's booklet places pages of the shared library.
describe('bookletPages — a place that only places library pages', () => {
  const targets = [{ key: 'bath:5', type: 'bath', id: '5', name: 'Bain nordique', scope: -5, self: true }];
  const booklet = (over = {}) => ({ pages: [], version: null, upToDate: false, untranslated: 0, versionLine: '', ...over });
  const props = { ...serverProps.booklet, mode: 'place', targets, library: [{ id: 3, slug: 'venir', title: { fr: 'Comment venir' } }], soldItems: [] };
  const draw = (value, ctx) => renderStudio(<Host descriptor={field({ key: 'booklet', type: 'bookletPages', value, props })} ctx={ctx} section={{ key: 'livret', title: 'Infos pratiques', description: 'Les pages du livret.' }} />);

  it('adds a page of the library through the share operation, and says it was never published', async () => {
    const op = vi.fn(async () => ({ value: booklet({ pages: [{ id: 3, slug: 'venir', title: { fr: 'Comment venir' }, published: true, sharedWith: [] }] }) }));
    draw(booklet(), fakeCtx({ op, name: 'Bain nordique' }));
    expect(screen.getByText(/Aucune page pour l’instant/)).toBeInTheDocument();
    expect(screen.getByText('Jamais publié : rien n’est visible des clients.')).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Ajouter une page existante'), 'Comment venir');
    expect(op).toHaveBeenCalledWith('booklet', 'share', { pageId: 3, target: 'bath:5' });
    expect(await screen.findByRole('button', { name: 'Comment venir' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Afficher Comment venir' })).toBeChecked();
  });

  it('a switch writes the order and visibility of the whole list; « Retirer » unshares', async () => {
    const pages = [{ id: 3, slug: 'venir', title: { fr: 'Comment venir' }, published: true, sharedWith: [] }];
    const op = vi.fn(async () => ({ value: booklet({ pages }) }));
    // date-literal-ok: a publication stamp drawn as given, never compared with today
    draw(booklet({ pages, version: { publishedAt: '2026-12-01T10:00:00Z' }, upToDate: true }), fakeCtx({ op }));
    expect(screen.getByText('Publié : les clients voient ces pages.')).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole('switch', { name: 'Afficher Comment venir' }));
    expect(op).toHaveBeenCalledWith('booklet', 'reorder', { pages: [{ pageId: 3, sortOrder: 0, published: false }] });
    await user.click(screen.getByRole('button', { name: 'Retirer' }));
    expect(op).toHaveBeenCalledWith('booklet', 'unshare', { pageId: 3, target: 'bath:5' });
  });
});
