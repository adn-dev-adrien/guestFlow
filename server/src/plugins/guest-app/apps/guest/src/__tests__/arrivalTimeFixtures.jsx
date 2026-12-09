// Shared fixtures of the arrival-hour suites (specs/guest-app/guest-app-arrival-time.md). Not a test file: the `/me.arrivalTime` cards, the hours the server lists, the
// quotes it answers, and a render of the home with the card.
import { ME_STAY, LODGING, baseRoutes } from './guestFixtures';

export const CONTACT = {
  name: 'Claire Morel', role: 'Accueil', phone: '06 11 22 33 44', telUrl: 'tel:0611223344',
};

const card = (over) => ({
  eyebrow: 'Votre arrivée', detail: 'samedi 5 décembre', time: '16:00', ...over,
});
export const CARD_SAY = card({ state: 'say', title: 'À quelle heure pensez-vous arriver ?', action: { key: 'say', label: 'Indiquer l’heure' } });
export const CARD_SAID = card({ state: 'said', title: 'Arrivée prévue à 18 h', time: '18:00', action: { key: 'change', label: 'Changer l’heure' } });
export const CARD_PENDING = card({
  state: 'pending', title: 'Arrivée à 14 h en attente de paiement', pending: { orderId: 41, paymentUrl: 'https://pay.example.test/l/arrival' }, action: { key: 'resume', label: 'Reprendre le paiement' },
});

export const meWithArrival = (arrivalTime, over = {}) => ({ ...ME_STAY, arrivalTime, ...over });

const entry = (time, label, state, surchargeLabel = null) => ({
  time, label, state, surcharge: surchargeLabel ? 48.33 : 0, surchargeLabel, fullSurcharge: state === 'early' ? 48.33 : 0,
});
export const LISTING = {
  current: '16:00',
  currentLabel: '16 h',
  answered: false,
  times: [
    entry('14:00', '14 h', 'early', '+ 48,33 €'),
    entry('15:00', '15 h', 'early', '+ 24,17 €'),
    entry('16:00', '16 h', 'included'),
    entry('17:00', '17 h', 'included'),
    entry('20:00', '20 h', 'included'),
  ],
  notes: [],
};

export const FREE_QUOTE = {
  time: '17:00', timeLabel: '17 h', changed: true, total: 0, totalLabel: '0 €', canCard: false, canNote: false, noteLabel: 'À payer à l’arrivée', bath: null, nonRefundableNotice: null,
};
export const PAID_QUOTE = {
  ...FREE_QUOTE,
  time: '14:00',
  timeLabel: '14 h',
  total: 48.33,
  totalLabel: '48,33 €',
  canCard: true,
  canNote: true,
  nonRefundableNotice: 'Supplément non remboursable, même en cas d’arrivée plus tardive.',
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
  fireEvent.click(await screen.findByRole('button', { name: /Indiquer l’heure|Changer l’heure/ }));
  await screen.findByRole('heading', { name: 'Heure d’arrivée' });
}

/** The bodies of the calls to `method path`, in order. */
export const bodiesOf = (calls, method, path) => calls.filter((c) => c.method === method && c.path === path).map((c) => c.body);
