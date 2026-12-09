/**
 * The studio's lodging switcher and Réglages (specs/guest-app/guest-app.md rules 41bis, 48). Admin only.
 *
 *   GET  /api/guest-app/studio/lodgings        rule 48 — every GuestFlow property, its live name, in or out of the app; `baths`: the bath spaces after them
 *                                              (specs/guest-app/guest-app-studio-bath-as-lodging.md rule 1)
 *   GET  /api/guest-app/studio/settings        the app settings, with the Soliomap sync state
 *   PUT  /api/guest-app/studio/settings        the keys sent, judged together (« À retirer » needs its place)
 *   POST /api/guest-app/studio/soliomap/sync   rule 48 — « Synchroniser »: the Soliomap feed read again now
 *   GET  /api/guest-app/studio/demo-link       demo mode rules 1, 2 — the demo link, created the first time it is shown
 *   POST /api/guest-app/studio/demo-link/regenerate   « Régénérer le lien »: the old link and its sessions die at once
 *
 * Nothing of GuestFlow is cached here: the properties, their names, the articles are read on every load. Only the
 * Soliomap feed, which lives outside GuestFlow, is (rule 15bis).
 */

const QRCode = require('qrcode');
const {
  DECLARED, MAX_PICKUP_PLACE, OWN_HOST_REFUSAL, ownHostsOf,
} = require('../settings');
const { estateOf, positionText } = require('../places');
const { demoLinkUrl } = require('../qrPoster');
const { MISSING: MISSING_APP_ADDRESS } = require('../appAddress');

const KEYS = Object.freeze(['appName', 'guestHost', 'soliomapUrl', 'soliomapEmbed', 'maxOrderTotal', 'fulfilment', 'pickupPlace', 'estatePosition', 'arrivalName', 'arrivalPosition', 'arrivalGooglePlaceId']);
const ARRIVAL_KEYS = Object.freeze(['arrivalName', 'arrivalPosition', 'arrivalGooglePlaceId']);
const OUT_OF_APP = 'Hors application';

const truthy = (v) => v === true || v === 1 || v === '1' || v === 'true';

/** « à l'instant », « il y a 2 min », « il y a 3 h », « le 6 nov. ». */
function agoLabel(at, now) {
  const minutes = Math.floor((now.getTime() - at.getTime()) / 60000);
  if (minutes < 1) return 'Synchronisé à l’instant';
  if (minutes < 60) return `Synchronisé il y a ${minutes} min`;
  if (minutes < 24 * 60) return `Synchronisé il y a ${Math.floor(minutes / 60)} h`;
  return `Synchronisé le ${new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'short' }).format(at)}`;
}

function syncView(last, now) {
  if (!last) return { syncedAt: null, syncedLabel: 'Pas encore synchronisé', ok: null, count: null };
  return {
    syncedAt: last.at.toISOString(),
    syncedLabel: last.ok ? agoLabel(last.at, now) : `Soliomap injoignable — ${agoLabel(last.at, now).toLowerCase()}`,
    ok: last.ok,
    count: last.count,
  };
}

function buildStudioSettingsController({
  lodgings, settingsStore, soliomapFeed, now, publicUrl = () => '', demoLinks = () => null, sessions = () => null,
  guestHost = () => null, forgetDemoSessions = () => {}, bathSpaces = () => ({ listAll: () => [] }),
}) {
  // A feed handed by a suite may know only `activities()`: it has never synchronised, and refreshes by reading.
  const lastSync = () => (typeof soliomapFeed.lastSync === 'function' ? soliomapFeed.lastSync() : null);
  const refresh = () => (typeof soliomapFeed.refresh === 'function' ? soliomapFeed.refresh() : soliomapFeed.activities());

  function lodgingsList(req, res) {
    return res.json({
      lodgings: lodgings().listAll().map((l) => ({
        propertyId: l.propertyId,
        name: l.name,
        enabled: l.enabled,
        hasLodgingCode: l.hasLodgingCode,
        stateLabel: l.enabled ? null : OUT_OF_APP,
      })),
      // specs/guest-app/guest-app-studio-bath-as-lodging.md rule 1 — the bath spaces follow the lodgings, in resource order, with a lodging's words.
      baths: bathSpaces().listAll().map((b) => ({
        resourceId: b.resourceId,
        name: b.name,
        enabled: b.enabled,
        stateLabel: b.enabled ? null : OUT_OF_APP,
      })),
    });
  }

  function view() {
    const get = (key) => settingsStore().get(key);
    return {
      appName: get('appName') || '',
      guestHost: get('guestHost') || '',
      soliomapUrl: get('soliomapUrl') || '',
      soliomapEmbed: truthy(get('soliomapEmbed')),
      maxOrderTotal: Number(get('maxOrderTotal')) || 500,
      fulfilment: get('fulfilment') === 'pickup' ? 'pickup' : 'delivery',
      pickupPlace: get('pickupPlace') || '',
      estatePosition: positionText(estateOf(get('estatePosition'))),
      arrivalName: get('arrivalName') || '',
      arrivalPosition: get('arrivalPosition') || '',
      arrivalGooglePlaceId: get('arrivalGooglePlaceId') || '',
      soliomap: syncView(lastSync(), now()),
    };
  }

  function read(req, res) {
    return res.json(view());
  }

  /** The stored shape of a key, after its own check. */
  const stored = (key, value) => {
    if (key === 'soliomapEmbed') return value ? '1' : '0';
    if (value === null || value === undefined) return null;
    return typeof value === 'string' ? value.trim() : String(value);
  };

  function write(req, res) {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) return res.status(400).json({ error: 'Requête invalide.' });
    if (Object.keys(body).some((key) => !KEYS.includes(key))) return res.status(400).json({ error: 'Réglage inconnu.' });
    if (body.soliomapEmbed !== undefined && typeof body.soliomapEmbed !== 'boolean') return res.status(400).json({ error: 'Préciser si Soliomap est intégré.' });
    if (body.pickupPlace !== undefined && body.pickupPlace !== null && typeof body.pickupPlace !== 'string') return res.status(400).json({ error: `Le lieu de retrait fait au plus ${MAX_PICKUP_PLACE} caractères.` });
    const patch = Object.fromEntries(Object.entries(body).map(([key, value]) => [key, stored(key, value)]));
    const failure = Object.entries(patch).map(([key, value]) => {
      const declared = DECLARED.find((d) => d.key === key);
      const error = declared && declared.validate ? declared.validate(value) : null;
      return error ? { error, key } : null;
    }).find(Boolean);
    if (failure) return res.status(400).json({ error: failure.error, ...(ARRIVAL_KEYS.includes(failure.key) ? { field: failure.key } : {}) });
    // Rule 58 — never GuestFlow's own address: the guest app would take the back office over on it.
    if (patch.guestHost && ownHostsOf({ publicUrl: publicUrl(), req }).has(patch.guestHost.toLowerCase())) {
      return res.status(400).json({ error: OWN_HOST_REFUSAL, field: 'guestHost' });
    }
    // Rule 41bis — « À retirer » asks for the pickup place, required to save.
    const mode = patch.fulfilment !== undefined ? patch.fulfilment : settingsStore().get('fulfilment');
    const place = patch.pickupPlace !== undefined ? patch.pickupPlace : settingsStore().get('pickupPlace');
    if (mode === 'pickup' && !String(place || '').trim()) return res.status(400).json({ error: 'Lieu de retrait des commandes requis.' });
    Object.entries(patch).forEach(([key, value]) => settingsStore().set(key, value));
    return res.json(view());
  }

  async function sync(req, res) {
    if (!settingsStore().get('soliomapUrl')) return res.status(409).json({ error: 'Il manque l’adresse de Soliomap.' });
    await refresh();
    return res.json(view().soliomap);
  }

  /** The demo link as the Studio shows it: its URL and the QR that opens it; 409 while the app has no address. */
  async function demoView(res, link) {
    const url = demoLinkUrl(guestHost(), link.token);
    res.set('Cache-Control', 'no-store');
    return res.json({ url, qrDataUri: await QRCode.toDataURL(url, { margin: 1, width: 440, errorCorrectionLevel: 'M' }), createdAt: link.createdAt });
  }

  const noHost = (res) => res.status(409).json({ error: MISSING_APP_ADDRESS });

  async function demoLinkRead(req, res, next) {
    try {
      if (!guestHost()) return noHost(res);
      return await demoView(res, demoLinks().ensure(now()));
    } catch (error) {
      return next(error);
    }
  }

  async function demoLinkRegenerate(req, res, next) {
    try {
      if (!guestHost()) return noHost(res);
      const { link, revokedId } = demoLinks().regenerate(now());
      if (revokedId !== null) forgetDemoSessions(sessions().endDemoSessions(revokedId));
      return await demoView(res, link);
    } catch (error) {
      return next(error);
    }
  }

  return {
    demoLinkRead, demoLinkRegenerate, lodgingsList, read, sync, write,
  };
}

module.exports = { buildStudioSettingsController, agoLabel };
