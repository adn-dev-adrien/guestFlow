// Ressources à l'heure — client module (specs/plugins/plugins-phase-3c-hourly-resources.md §3.E): the
// Calendrier › Ressources page, the hourly block of the resource form, the sessions under a fiche
// line, the « Planifier » step of the arrival SAS and the timed cards of the planning.
import { lazy } from 'react';
import HotTubIcon from '@mui/icons-material/HotTub';
import {
  initialValue, payloadOf, recapNotes,
} from './sasStep';
import { countResourceTasks } from './planningTasks';
import { hourlyPriceForm } from './hourlyPriceForm';

const isPerHour = (resource) => resource && resource.priceType === 'per_hour';

export default {
  id: 'hourly-resources',
  contributes: {
    routes: [
      { path: '/resource-planning', Component: lazy(() => import('./ResourcePlanningPage')), roles: ['admin'] },
      // The fiche of a booking outside a stay (specs/resources/outside-booking-fiche-page.md rules 1-2); no nav item, it is reached from a card, the planning, the SAS or a list.
      // `/passages/nouveau` is declared before `:bookingId` so « nouveau » is never read as an id.
      { path: '/passages/nouveau', Component: lazy(() => import('./OutsideBookingPage')), roles: ['admin'] },
      { path: '/passages/:bookingId', Component: lazy(() => import('./OutsideBookingPage')), roles: ['admin'] },
    ],
    // The day's outside visits among « Arrivées du jour » (specs/resources/outside-booking-fiche-page.md rule 21): the server's items of `kind: 'visit'`.
    'dashboard.arrivals': [{
      key: 'visit',
      kind: 'visit',
      Row: lazy(() => import('./DashboardVisitRow').then((m) => ({ default: m.VisitRow }))),
      Card: lazy(() => import('./DashboardVisitRow').then((m) => ({ default: m.VisitCard }))),
    }],
    'calendar.menu': [{ path: '/resource-planning', label: 'Ressources' }],
    // What the settings search finds Options & ressources by while hours are sold
    // (specs/platforms/platform-settings-relay-and-review.md rule 10).
    'settings.keywords': [{ key: 'hourly', path: '/parametres/options-ressources', keywords: ['Ressources à l’heure', 'Créneaux', 'Sauna', 'Spa'] }],
    // specs/resources/resource-booking-pricing-and-invoicing.md rule 5 (A1) — « TVA des ventes hors séjour ».
    'settings.integrations': [{ key: 'hourly-vat', order: 60, tabLabel: 'Ressources à l’heure', keywords: ['TVA', 'Bain nordique', 'Hors séjour'], Component: lazy(() => import('./SettingsSection')) }],
    'resources.fields': [{
      key: 'hourly', appliesTo: isPerHour, Component: lazy(() => import('./HourlyResourceFields')),
    }],
    // Every price of an hourly resource, in the « Prix » section of its editor (gift-voucher-week-weekend-and-print spec rules 1, 28): the grids, and the form model the core's
    // resource form asks (defaults, stored ⇄ typed, payload, checks).
    'resources.priceFields': [{
      key: 'hourly-prices',
      // Sessions need a reservation: no picker on a devis (specs/devis/devis-accept-to-reservation.md rule 11).
      appliesTo: (resource, { isDevis } = {}) => !isDevis && isPerHour(resource) && Boolean(resource.showsPlanningCard),
      Component: lazy(() => import('./HourlyPriceGrids')),
      form: hourlyPriceForm,
    }],
    'reservation.resourceLine': [{
      key: 'sessions',
      // Sessions need a reservation: no picker on a devis (specs/devis/devis-accept-to-reservation.md rule 11).
      appliesTo: (resource, { isDevis } = {}) => !isDevis && isPerHour(resource) && Boolean(resource.showsPlanningCard),
      Component: lazy(() => import('./ResourceSessionsPicker')),
    }],
    // Right after the read-only prestations list (specs/resources/hourly-resource-quantity-and-sas-scheduling.md
    // §3.4 rule 17), while hours are left to place.
    'sas.arrival.steps': [{
      key: 'resourceScheduling',
      title: 'Planifier',
      Icon: HotTubIcon,
      after: 'options',
      isShown: (data) => Boolean(data && data.applicable),
      skipLabel: 'Planifier plus tard',
      initialValue,
      payloadOf,
      recapNotes,
      Component: lazy(() => import('./SasSchedulingStep')),
    }],
    // specs/planning/calendar-bath-sessions.md — the sessions drawn in the all-logements calendar.
    'calendar.items': [{
      key: 'resources',
      Icon: HotTubIcon,
      load: (range) => import('./calendarItems').then((m) => m.loadCalendarItems(range)),
    }],
    'planning.days': [{
      key: 'resources',
      order: 5,
      timed: true,
      load: (range) => import('./planningDays').then((m) => m.loadResourceDays(range)),
      countTasks: countResourceTasks,
      Component: lazy(() => import('./PlanningResourceCard')),
      errorMessage: "Les ressources n'ont pas pu être chargées.",
    }],
  },
};
