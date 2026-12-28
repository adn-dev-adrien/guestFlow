/**
 * The stay link in the reminder e-mails (specs/guest-app/guest-app.md rule 9bis b), declared by this plugin like the gate
 * key's variables are by `gate-access`. `{{stayAppUrl}}` is the stay's « Mon séjour » link, else the gate key's link,
 * so the sentence always has a link to give; `hasStayApp` says whether it is the app's own. While the plugin is
 * inactive both are empty — a template keeps its gate paragraph under `hasGateAccess`.
 *
 * Rule 14 of `guest-app-come-to-estate.md` — `{{stayAppRouteUrl}}` is that same link opening on the « Venir au domaine » card, `hasStayAppRoute` its flag:
 * only for the app's own link and while the estate has a destination.
 *
 * Rules 70, 89 — two more flags, for the J-7 and J-2 paragraph that tells the guests what they can already do: `hasStayAppShop`
 * (the stay link is the app's own, the lodging shows the shop with an article sold, and orders are taken for the stay) and
 * `hasStayAppBath` (on top of it, the stay holds the nordic bath or has free minutes of it left); `hasStayAppShopOnly` is the shop
 * without the bath, so a paragraph of two flat blocks (the renderer does not nest) never promises a bath the stay does not have.
 */

const SCOPE = Object.freeze(['confirmation', 'j7', 'j2']);
const TOKENS = Object.freeze([
  { name: 'stayAppUrl', label: 'Lien Mon séjour', in: SCOPE },
  { name: 'stayAppRouteUrl', label: 'Lien Mon séjour vers l’itinéraire', in: SCOPE },
  // specs/emails/pre-arrival-app-entries.md rule 1 — the last day the beds can be entered (`YYYY-MM-DD`).
  { name: 'bedPlanDeadline', label: 'Dernier jour pour les couchages', in: ['confirmation', 'j7'] },
]);
const FLAGS = Object.freeze([
  { name: 'hasStayApp', label: 'Si lien Mon séjour', in: SCOPE },
  { name: 'hasStayAppGate', label: 'Si portail dans Mon séjour', in: SCOPE },
  { name: 'hasStayAppRoute', label: 'Si lien Mon séjour vers l’itinéraire', in: SCOPE },
  { name: 'hasStayAppShop', label: 'Si boutique Mon séjour', in: SCOPE },
  { name: 'hasStayAppBath', label: 'Si bain nordique à programmer', in: SCOPE },
  // The renderer's conditionals do not nest: the J-7 paragraph is two flat blocks, with the bath and without it.
  { name: 'hasStayAppShopOnly', label: 'Si boutique Mon séjour sans bain', in: SCOPE },
  { name: 'hasBedPlanToFill', label: 'Si couchages à répartir dans l’application', in: ['confirmation', 'j7'] },
  { name: 'hasBedPlanDone', label: 'Si couchages déjà répartis dans l’application', in: ['confirmation', 'j7'] },
  { name: 'hasBabyBedInApp', label: 'Si lit bébé à réserver dans l’application', in: ['j7'] },
]);

// specs/guest-app/guest-app-come-to-estate.md rule 14 — the query the app reads to open on its « Venir au domaine » card.
const ROUTE_QUERY = '?ouvrir=venir';

function stayAppEmailContext({
  stayUrl, gateUrl, gate = false, shop = false, bath = false, destination = false, bedPlan = null, cotInApp = false,
}) {
  const own = stayUrl ? String(stayUrl) : '';
  const routeUrl = own && destination ? `${own}${ROUTE_QUERY}` : '';
  const hasShop = Boolean(own) && Boolean(shop);
  return {
    tokens: { stayAppUrl: own || (gateUrl ? String(gateUrl) : ''), stayAppRouteUrl: routeUrl, bedPlanDeadline: own && bedPlan ? bedPlan.deadline : '' },
    flags: {
      hasStayApp: Boolean(own), hasStayAppGate: Boolean(own) && Boolean(gate), hasStayAppRoute: Boolean(routeUrl), hasStayAppShop: hasShop, hasStayAppBath: hasShop && Boolean(bath), hasStayAppShopOnly: hasShop && !bath,
      hasBedPlanToFill: Boolean(own && bedPlan && bedPlan.state === 'toFill'),
      hasBedPlanDone: Boolean(own && bedPlan && bedPlan.state === 'done'),
      hasBabyBedInApp: Boolean(own) && Boolean(cotInApp),
    },
  };
}

module.exports = { ROUTE_QUERY, TOKENS, FLAGS, stayAppEmailContext };
