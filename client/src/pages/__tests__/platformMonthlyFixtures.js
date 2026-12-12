// Fixture of the « Plateformes par mois » suites (specs/accounting/platform-monthly-nights-and-revenue.md): a payload shaped as
// the server sends it. Not a test file.
const DIRECT = { key: 'direct', label: 'Direct', color: '#2F5D46' };
const AIRBNB = { key: 'platform:airbnb', label: 'Airbnb', color: '#C93848' };

const present = (nights, net, commission = 0) => ({
  nights,
  net,
  gross: net + commission,
  commission,
  commissionRate: net + commission > 0 ? Math.round((commission / (net + commission)) * 1000) / 10 : null,
  netPerNight: nights > 0 ? Math.round((net / nights) * 100) / 100 : null,
});
const figure = (previous, change) => ({ previous, change, trend: change == null ? null : (change > 0 ? 'up' : 'down') });

function cell(nights, net, shareNights, shareNet, previous = null, commission = 0) {
  return {
    ...present(nights, net, commission),
    share: { nights: shareNights, net: shareNet },
    previous,
    change: previous ? {
      nights: figure(previous.nights, 50),
      net: figure(previous.net, 25),
      points: { shareNights: 10, shareNet: -5, commissionRate: 2 },
    } : null,
  };
}
const before = (nights, net, shareNights, shareNet, commission = 0) => ({ ...present(nights, net, commission), share: { nights: shareNights, net: shareNet } });

const total = (nights, net, previous) => ({
  ...present(nights, net),
  previous: previous ? present(previous.nights, previous.net) : null,
  change: previous ? { nights: figure(previous.nights, 20), net: figure(previous.net, 12.5), points: {} } : null,
});

const row = (ch, rank, nights, net, share, shareChange) => ({
  key: ch.key, label: ch.label, color: ch.color, rank, nights, net, share, shareChange,
});

export const PAYLOAD = {
  exercise: { key: 2027, label: '2026-2027', from: '2026-10-01', to: '2027-09-30', isCurrent: true }, // date-literal-ok: a fixture payload
  previousExercise: { key: 2026, label: '2025-2026' },
  exercises: [{ key: 2027, label: '2026-2027', isCurrent: true }, { key: 2026, label: '2025-2026', isCurrent: false }],
  propertyId: null,
  properties: [{ id: 1, name: 'Le gîte' }, { id: 2, name: "L'Estiva" }],
  comparable: true,
  notice: null,
  empty: false,
  channels: [DIRECT, AIRBNB],
  months: [
    {
      month: '2026-10', label: 'Octobre 2026', short: 'oct.', previousLabel: 'octobre 2025', comparable: true, asOf: false, over: true, // date-literal-ok: a fixture payload
      cells: {
        direct: cell(10, 1000, 62.5, 70, before(8, 800, 60, 65, 0)),
        'platform:airbnb': cell(6, 430, 37.5, 30, before(4, 400, 40, 35, 40), 70),
      },
      total: total(16, 1430, { nights: 12, net: 1200 }),
    },
    {
      month: '2026-11', label: 'Novembre 2026', short: 'nov.', previousLabel: 'novembre 2025', comparable: false, asOf: false, over: true, // date-literal-ok: a fixture payload
      cells: { direct: cell(5, 500, 100, 100), 'platform:airbnb': cell(0, 0, 0, 0) },
      total: total(5, 500, null),
    },
    {
      month: '2026-12', label: 'Décembre 2026', short: 'déc.', previousLabel: 'décembre 2025', comparable: true, asOf: true, over: false, // date-literal-ok: a fixture payload
      cells: {
        direct: cell(2, 200, 100, 100, before(1, 100, 100, 100)),
        'platform:airbnb': cell(0, 0, 0, 0, before(0, 0, null, null)),
      },
      total: total(2, 200, { nights: 1, net: 100 }),
    },
  ],
  totals: {},
  ranking: {
    series: [DIRECT, AIRBNB],
    exercises: [
      {
        key: 2027, label: '2026-2027', current: true, ahead: true, previousLabel: '2025-2026', total: { nights: 289, net: 37174 }, change: { nights: 25.1, net: 26, asOf: true }, changeNote: 'pas de mois comparable',
        rows: {
          nights: [row(DIRECT, 1, 104, 13812, 37, 6), row(AIRBNB, 2, 90, 9000, 63, -6)],
          net: [row(AIRBNB, 1, 90, 9000, 40, -2), row(DIRECT, 2, 104, 13812, 60, 2)],
        },
      },
      {
        key: 2026, label: '2025-2026', current: false, ahead: false, previousLabel: '2024-2025', total: { nights: 210, net: 29000 }, change: null, changeNote: "pas d'an dernier",
        rows: {
          nights: [row(DIRECT, 1, 80, 9000, 100, null)],
          net: [row(DIRECT, 1, 80, 9000, 100, null)],
        },
      },
    ],
    yearView: [
      { key: 2026, label: '2025-2026', current: false, segments: { direct: { nights: { done: 80, pending: 0 }, net: { done: 9000, pending: 0 } }, 'platform:airbnb': { nights: { done: 0, pending: 0 }, net: { done: 0, pending: 0 } } } },
      { key: 2027, label: '2026-2027', current: true, segments: { direct: { nights: { done: 90, pending: 14 }, net: { done: 12000, pending: 1812 } }, 'platform:airbnb': { nights: { done: 80, pending: 10 }, net: { done: 8000, pending: 1000 } } } },
    ],
  },
};

export const EMPTY_PAYLOAD = {
  ...PAYLOAD, empty: true, channels: [], months: [], comparable: false, notice: "Historique depuis octobre 2026 : pas encore d'an dernier à comparer.",
  ranking: { series: [], exercises: [], yearView: [] },
};

export function setupMatchMedia(matches = false) {
  window.matchMedia = () => ({
    matches, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
  });
}
