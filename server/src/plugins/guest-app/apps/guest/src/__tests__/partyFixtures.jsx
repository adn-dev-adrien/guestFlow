// Shared fixture of the « Voyageurs » suites (specs/guest-app/guest-app-party-and-beds.md). Not a test file: the payloads as the server sends them.
export const KINDS = [
  { key: 'adults', label: 'Adultes', count: 2, group: 'guests' },
  { key: 'teens', label: 'Adolescents', count: 0, group: 'guests' },
  { key: 'children', label: 'Enfants', count: 0, group: 'guests' },
  { key: 'babies', label: 'Bébés', count: 0, group: 'babies' },
];

/** `GET /party`: 2 adults of a lodging of 4 persons (2 left), babies in addition. */
export const page = (over = {}) => ({
  partyLabel: '2 voyageurs',
  kinds: KINDS,
  left: { guests: 2, babies: 1 },
  capacity: { sentence: 'La Granja accueille jusqu’à 4 personnes, bébés en plus.', state: 'open', reachedSentence: 'Capacité atteinte : 4 personnes', stateSentence: null },
  offered: true,
  payments: { canCard: true, canNote: true, noteLabel: 'À l’arrivée' },
  ...over,
});

export const QUOTE = {
  lines: [
    { label: '2 voyageurs compris dans votre tarif', amountLabel: 'compris', amountCents: 0 },
    { label: 'Supplément voyageur supplémentaire, séjour entier', amountLabel: '30 €', amountCents: 3000 },
  ],
  totalCents: 3000,
  totalLabel: '30 €',
  free: false,
  canCard: true,
  canNote: true,
  noteLabel: 'À l’arrivée',
  buttons: { card: 'Payer 30 € et ajouter', note: 'Ajouter · 30 € à l’arrivée', none: 'Ajouter 1 voyageur' },
};
