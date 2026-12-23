// Shared fixtures of the arrival-hour suites (specs/guest-app/guest-app-arrival-time.md). Not a test file: the `/me.arrivalTime` cards, the hours the server lists, the
// quotes it answers, and a render of the home with the card.
import { ME_STAY, LODGING, baseRoutes } from './guestFixtures';

export const CONTACT = {
  name: 'Claire Morel', role: 'Accueil', phone: '06 11 22 33 44', telUrl: 'tel:0611223344',
};

const card = (over) => ({
  eyebrow: 'Vos horaires', detail: 'samedi 5 décembre', time: '16:00', startDate: '2099-07-06', closable: false, ...over,
});
export const CARD_SAY = card({ state: 'choose', title: 'Choisissez vos horaires', action: { key: 'say', label: 'Choisir mes horaires' } });
export const CARD_SAID = card({ state: 'said', title: 'Arrivée à 18 h · départ à 11 h', time: '18:00', action: { key: 'change', label: 'Changer mes horaires' } });
export const CARD_PENDING = card({
  state: 'pending', title: 'Horaires en attente de paiement', pending: { orderId: 41, paymentUrl: 'https://pay.example.test/l/arrival' }, action: { key: 'resume', label: 'Reprendre le paiement' },
});
export const CARD_DEPARTURE = card({ state: 'departure', title: 'Départ à 11 h', action: { key: 'change', label: 'Changer mon départ' }, closable: true });

export const meWithArrival = (arrivalTime, over = {}) => ({ ...ME_STAY, arrivalTime, ...over });

const entry = (time, label, priceLabel = null) => ({
  time, label, priceLabel: priceLabel || 'Incluse', included: !priceLabel,
});
const ARRIVAL = {
  current: '16:00',
  currentLabel: '16 h',
  bound: null,
  locked: null,
  times: [entry('14:00', '14 h', '+ 48,33 €'), entry('15:00', '15 h', '+ 24,17 €'), entry('16:00', '16 h'), entry('17:00', '17 h'), entry('20:00', '20 h')],
};
export const DEPARTURE = {
  current: '11:00',
  currentLabel: '11 h',
  bound: 'Jusqu’à 13 h.',
  closedNotice: null,
  locked: null,
  times: [entry('10:00', '10 h'), entry('11:00', '11 h'), entry('12:00', '12 h', '+ 30 €'), entry('13:00', '13 h', '+ 60 €')],
};
export const LISTING = {
  answered: false,
  arrival: ARRIVAL,
  departure: null,
  refundNotice: 'Remboursable jusqu’à 2 jours avant l’arrivée.',
  footnote: 'Les heures hors forfait sont facturées à la nuitée entière.',
};
export const LISTING_BOTH = { ...LISTING, departure: DEPARTURE };

export const FREE_QUOTE = {
  time: '17:00', timeLabel: '17 h', changed: true, total: 0, totalLabel: '0 €', lines: [], canCard: false, canNote: false, noteLabel: 'À payer à l’arrivée', bath: null, nonRefundableNotice: null, refundNotice: null,
};
export const PAID_QUOTE = {
  ...FREE_QUOTE,
  time: '14:00',
  timeLabel: '14 h',
  total: 48.33,
  totalLabel: '48,33 €',
  lines: [{ key: 'arrival', label: 'Arrivée · 14 h', amount: 48.33, amountLabel: '48,33 €' }],
  canCard: true,
  canNote: true,
  refundNotice: 'Remboursable jusqu’à 2 jours avant l’arrivée.',
};

export const BATH_SESSION = {
  resourceId: 5,
  date: '2099-07-06',
  start: '17:00',
  end: '18:00',
  label: 'Bain nordique · sam. 6 juil., 17 h – 18 h',
  message: 'Votre bain nordique est prévu à 17 h, avant votre arrivée.',
  movable: true,
  regime: 'heating',
  notice: 'Le bain est en chauffe : une heure plus tard au maximum.',
  days: [{
    date: '2099-07-06', label: 'sam. 6 juil.', available: true, slots: [{
      start: '18:00', end: '19:00', label: '18 h – 19 h', state: 'free', band: 'day', priceLabel: 'Sans supplément', supplement: 0,
    }],
  }],
};
export const BATH_QUOTE = { ...FREE_QUOTE, time: '18:30', timeLabel: '18 h 30', bath: { sessions: [BATH_SESSION] } };

export const arrivalRoutes = (over = {}, arrivalTime = CARD_SAY) => baseRoutes({
  'GET /me': meWithArrival(arrivalTime),
  'GET /lodging': { ...LODGING, contacts: [CONTACT] },
  'GET /arrival-time': LISTING,
  ...over,
});

/** Renders the home and opens the arrival sheet; resolves once the hours are drawn. */
export async function openSheet(path = '/') {
  const { renderApp: render } = await import('./guestFixtures');
  const { fireEvent, screen } = await import('@testing-library/react');
  render(path);
  fireEvent.click(await screen.findByRole('button', { name: /Choisir mes horaires|Changer mes horaires|Changer mon départ/ }));
  await screen.findByRole('heading', { name: 'Vos horaires' });
}

/** Unfolds the `part` picker (« Arrivée » or « Départ ») and chooses the hour whose row starts with `name`. */
export async function chooseHour(part, name) {
  const { fireEvent, screen } = await import('@testing-library/react');
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${part} :`) }));
  fireEvent.click(await screen.findByRole('option', { name: new RegExp(`^${name}`) }));
}

/** The bodies of the calls to `method path`, in order. */
export const bodiesOf = (calls, method, path) => calls.filter((c) => c.method === method && c.path === path).map((c) => c.body);
