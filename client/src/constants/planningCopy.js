/** French strings of the home day lists and of the planning timeline (specs/planning/dashboard-planning-scroll.md §6). */

export const UPCOMING_EVENTS_TITLE = 'Événements à venir';
export const NO_EVENT_TODAY = "Aucun événement aujourd'hui";
// specs/planning/dashboard-upcoming-events.md rule 9 — the header band of a tile names what happens.
export const EVENT_KIND_LABELS = Object.freeze({ departure: 'Départ', arrival: 'Arrivée', session: 'Séance' });
export const NEXT_ARRIVAL_TITLE = 'Prochaine arrivée';
export const STAYS_IN_PROGRESS_TITLE = 'Séjours en cours';

export const NOTHING_PLANNED = 'Rien de prévu';
export const NOTHING_PLANNED_TODAY = "Rien de prévu aujourd'hui";
export const NOTHING_PLANNED_DAY = 'Rien de prévu ce jour.';
export const TODAY_ACTION = "Aujourd'hui";
export const EDGE_ERROR = "Ces jours n'ont pas pu être chargés.";
export const RELOAD_ERROR = "Ces jours n'ont pas pu être actualisés.";

// specs/planning/planning-two-views.md — the two views, the filter and the words of a line.
export const VIEW_TODO = 'À faire';
export const VIEW_OCCUPATION = 'Occupation';
export const VIEWS_LABEL = 'Vue du planning';
export const FILTER_LABEL = 'Logement';
export const FILTER_ALL = 'Tous les logements';
export const OPEN_DAY_ACTION = 'Voir ce jour dans « À faire »';
export const NOTE_ACTION = 'Note du jour';
export const NOTE_CONFLICT_TITLE = 'Conflit de réservation';

export const ARRIVAL_COPY = Object.freeze({
  readyDone: 'Logement prêt',
  markReady: 'Marquer comme prêt',
  beds: 'Lits',
  options: 'Options',
  resources: 'Ressources',
  note: 'Note',
  openFiche: 'Ouvrir la fiche',
  openClient: 'Fiche client',
  noLinen: 'Linge de lit non pris',
  linenShort: (capacity, required) => `Linge de lit insuffisant : ${capacity} couchage${capacity > 1 ? 's' : ''} pour ${required} pers.`,
  complement: 'Complément à percevoir',
  complementCollected: 'Complément perçu',
  caution: 'Caution à percevoir',
});

export const DEPARTURE_COPY = Object.freeze({
  doneLabel: 'Départ validé',
  markDone: 'Valider le départ',
  handoverNote: 'Note d’arrivée',
  cleaning: 'Ménage',
  complementDue: 'Complément à percevoir',
  note: 'Note',
});

export const OPTION_COPY = Object.freeze({
  prepared: 'Préparé',
  markPrepared: 'Marquer comme préparé',
  drinks: 'Boissons',
  food: 'À manger',
  note: 'Note',
  openFiche: 'Ouvrir la fiche',
  openPreparation: 'Ouvrir la préparation',
});

export const taskCountLabel = (done, total) => `${done} sur ${total} fait${done > 1 ? 's' : ''}`;

export const STAY_EVENT_COPY = Object.freeze({
  readyTitle: 'Logement prêt',
  ready: 'Prêt',
  arrivedTitle: 'Locataires arrivés',
  arrived: 'Arrivé',
  leftTitle: 'Départ effectué',
  left: 'Parti',
  extras: 'Options',
  // The folded detail's summary row, in the order the detail is read (« Lits, options, note »).
  summaryBeds: 'lits',
  summaryExtras: 'options',
  summaryNote: 'note',
});
