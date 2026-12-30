// Application clients — client module (specs/guest-app/guest-app.md §4.2).
import { lazy } from 'react';
import RoomServiceOutlinedIcon from '@mui/icons-material/RoomServiceOutlined';
import EvStationOutlinedIcon from '@mui/icons-material/EvStationOutlined';
import QrCode2Icon from '@mui/icons-material/QrCode2';
import { countOrderTasks } from './planningOrderTasks';

const itemFields = (key) => ({
  key,
  order: 90,
  section: { title: 'Application clients' },
  Component: lazy(() => import('./GuestAppItemFields')),
});

export default {
  id: 'guest-app',
  contributes: {
    // Rule 44bis — « Commandes clients » on the home, beside « Nouvelles réservations ».
    'dashboard.alerts': [{ key: 'guest-orders-recent', order: 15, Component: lazy(() => import('./RecentOrdersAlert')) }],
    'settings.integrations': [{
      key: 'guest-app',
      order: 80,
      tabLabel: 'Application clients',
      keywords: ['Application clients', 'Mon séjour', 'Livret', 'QR', 'Studio'],
      Component: lazy(() => import('./SettingsGuestAppSection')),
    }, {
      key: 'guest-app-place',
      order: 81,
      keywords: ['Venir au domaine', 'Itinéraire', 'Contacts des clients', 'Contacts', 'Nom dans la navigation'],
      Component: lazy(() => import('./SettingsGuestPlaceSection')),
    }],
    // specs/guest-app/guest-app.md rule 9bis (a) — « Mon séjour » takes the SAS « Portail » step over while the SAS data says
    // this stay has a link; the gate key's own step becomes its « QR du portail seul ».
    'sas.portal': [{
      key: 'stay-app',
      order: 5,
      leadsStep: { title: 'QR Code de l’application « Mon Séjour »' },
      Component: lazy(() => import('./SasStayAppStep')),
    }],
    // Rule 71 — « Commandes Mon séjour »: the orders the stay took in the app before its arrival, just before the recap.
    'sas.arrival.steps': [{
      key: 'stay-app-orders',
      title: 'Commandes Mon séjour',
      Icon: RoomServiceOutlinedIcon,
      isShown: (data) => Boolean(data && data.ordersAtArrival && data.ordersAtArrival.orders.length),
      // The recap recalls the line the server words (rule 71); a step with no value yet recalls nothing, so it is seeded.
      initialValue: () => ({}),
      recapNotes: (value, data) => (data && data.ordersAtArrival && data.ordersAtArrival.recapNote ? [data.ordersAtArrival.recapNote] : []),
      Component: lazy(() => import('./SasArrivalOrdersStep')),
    }],
    // specs/guest-app/guest-app-link-email.md rule 3 — the same QR block as a step of an outside session's arrival SAS, after « Arrivée »; `load` is the probe: no link, no step.
    'outsideBooking.arrival.steps': [{
      key: 'bath-app',
      order: 10,
      title: 'QR Code de l’application « Mon bain »',
      Icon: QrCode2Icon,
      // Imported on use: the registry loads this file before the SDK is ready (a test mocking `../sdk` too).
      load: async (bookingId) => (await import('./guestAppApi')).default.getBathLink(bookingId),
      Component: lazy(() => import('./BathAppStep')),
    }],
    // specs/guest-app/guest-app-bath-session-access.md rule 4 — the outside booking's « Mon bain » link: its QR and its buttons (the shared AppLinkPanel), one icon of the fiche « Passage »'s bar.
    'outsideBooking.barActions': [{
      key: 'bath-link',
      order: 10,
      Icon: QrCode2Icon,
      tooltip: 'Lien Mon bain',
      Dialog: lazy(() => import('./BathLinkDialog')),
    }],
    // specs/sas/arrival-sas-rework.md rule 19 — the stay's QR is one icon of the fiche's page bar, no longer a card far down the page.
    'reservation.barActions': [{
      key: 'stay-app-qr',
      order: 10,
      Icon: QrCode2Icon,
      tooltip: 'QR Mon séjour',
      Dialog: lazy(() => import('./StayAppQrDialog')),
    }, {
      // specs/guest-app/guest-app-ev-charging.md rule 4 — the garage socket on the fiche of a stay that can pay, or of the payer.
      key: 'ev-charge',
      order: 20,
      Icon: EvStationOutlinedIcon,
      tooltip: 'Prise VE',
      load: async (reservationId) => {
        const view = await (await import('./guestAppApi')).default.getEvCharging();
        const id = Number(reservationId);
        return Boolean(view.configured && ((view.payer && view.payer.reservationId === id) || view.candidates.some((c) => c.reservationId === id)));
      },
      Dialog: lazy(() => import('./EvChargingDialog')),
    }],
    // specs/guest-app/guest-app-arrival-signal.md rule 15 — « Arrivé à 16 h 42 (signalé par le client) » under the arrival hour of the fiche and of the « Passage » fiche, and the chip of the planning cards.
    'reservation.arrivalLine': [{ key: 'arrival-signal', Component: lazy(() => import('./ArrivalSignalLine')) }, { key: 'overflow-link', Component: lazy(() => import('./OverflowLinkLine')) }],
    // specs/guest-app/guest-app-party-and-beds.md rule 30 — the bed plan the guest validated, read-only under the linen bed counters of the fiche.
    'reservation.linenBeds': [{ key: 'bed-plan', Component: lazy(() => import('./BedPlanFicheBlock')) }],
    'outsideBooking.arrivalLine': [{ key: 'arrival-signal', Component: lazy(() => import('./ArrivalSignalLine')) }],
    'planning.arrivalChip': [{ key: 'arrival-signal', Component: lazy(() => import('./ArrivalSignalChip')) }],
    // Rules 22, 37bis — the « Application clients » section of the option and resource editors, stock included.
    'options.fields': [itemFields('guest-app')],
    'resources.fields': [itemFields('guest-app')],
    // Rule 37quater — « Stock : épuisé » under a line of the fiche, a warning that never blocks.
    'reservation.optionLine': [{ key: 'stock', appliesTo: () => true, Component: lazy(() => import('./StockLineWarning')) }],
    'reservation.resourceLine': [{ key: 'stock', appliesTo: () => true, Component: lazy(() => import('./StockLineWarning')) }],
    // Rule 45 — « Commandes clients », in the day-to-day group of the side menu. Admin only: the reception role sees
    // only the dashboard, the planning and its account (specs/sas/reception-role-checkin-only.md); it marks an order
    // delivered from the order's card on the planning.
    routes: [
      { path: '/commandes-app', Component: lazy(() => import('./GuestOrdersPage')), roles: ['admin'] },
    ],
    'nav.items': [
      { path: '/commandes-app', label: 'Commandes clients', Icon: RoomServiceOutlinedIcon, after: '/planning' },
    ],
    // specs/guest-app/guest-app-ev-charging.md rule 4 — who the garage socket bills, a line of the home (admin and « Accueil »).
    'dashboard.status': [{ key: 'ev-charge', order: 10, Component: lazy(() => import('./EvChargingHomeLine')) }],
    // specs/guest-app/guest-app-ev-charging.md rule 12 — the departure SAS stops and bills the garage socket before anything else.
    'sas.departure.steps': [{
      key: 'ev-charge',
      title: 'Prise VE',
      Icon: EvStationOutlinedIcon,
      after: 'intro',
      // The step stays on once the charge is stopped (`value.done`), so « Suivant » goes on to the other pages instead of jumping to the recap.
      isShown: (data, value) => Boolean((data && data.evCharge) || (value && value.done)),
      Component: lazy(() => import('./SasEvChargeStep')),
    }],
    // Rule 43 — the « Commande client » cards on the planning day of their delivery time.
    'planning.days': [{
      key: 'guest-orders',
      order: 20,
      timed: true,
      load: (range) => import('./planningOrders').then((m) => m.loadOrderDays(range)),
      countTasks: countOrderTasks,
      Component: lazy(() => import('./PlanningOrderCard')),
      errorMessage: "Les commandes clients n'ont pas pu être chargées.",
    }],
  },
};
