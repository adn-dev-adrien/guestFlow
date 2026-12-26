// Shared fixture of the « Couchages » suites (specs/guest-app/guest-app-party-and-beds.md). Not a test file: the page's payload as the server sends it.
export const bed = (id, type, extra = false, note = null) => ({ id, type, extra: extra || type === 'extra', places: { double: 2, single: 1, bunk: 2, extra: 1 }[type], note });

export const FLOORS = [
  { id: 'f1', name: '1er étage', rooms: [
    { id: 'marron', name: 'Chambre Marron', cots: 1, note: null, beds: [bed('m1', 'double')] },
    { id: 'verte', name: 'Chambre Verte', cots: 2, note: null, beds: [bed('v1', 'double'), bed('v2', 'bunk', false, 'Lit du haut à partir de 6 ans')] },
  ] },
  { id: 'f2', name: 'Grenier', rooms: [
    { id: 'dortoir', name: 'Dortoir', cots: 0, note: 'Lit bébé non adapté au grenier', beds: [bed('d1', 'single'), bed('e1', 'extra')] },
  ] },
];

/** `GET /beds`: 6 regular places in all (2 + 2 + 2 + 1... see FLOORS), `travellers` of them to place. */
export const page = (over = {}) => ({
  floors: FLOORS,
  travellers: 5,
  babies: 0,
  babyBeds: 0,
  cotsToPlace: 0,
  cotsSurplusSentence: null,
  assignment: null,
  planChanged: false,
  doubleHoldsOne: false,
  suggestion: { beds: { m1: 2, v1: 2, v2: 1 }, cots: {} },
  frozen: false,
  frozenSentence: null,
  deadline: '2020-12-24',
  hint: 'Modifiable jusqu’au 24 décembre.',
  ...over,
});

export const SAVED = {
  assignment: { beds: {}, cots: {}, message: '', validatedAt: '2020-12-20T10:00:00.000Z' },
  counters: { singleBeds: 1, doubleBeds: 2 },
  lines: [{ roomId: 'marron', room: 'Chambre Marron', text: 'lit double ×2' }],
  notice: 'C’est noté : les lits seront faits ainsi à votre arrivée.',
  hint: 'Modifiable jusqu’au 24 décembre.',
};
