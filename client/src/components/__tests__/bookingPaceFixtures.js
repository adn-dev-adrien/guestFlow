// Shared payloads of the booking-pace card suites (specs/pricing/booking-pace-readability.md §4.3). Not a test file.

export const rowFixture = (o = {}) => ({
  month: '2027-06', past: false, label: 'juin 2027', tick: 'juin', current: 6, sameTimeLastYear: 4, lastYearFinal: 62, delta: 2,
  tone: 'success', deltaLabel: '▲ +2', figures: '6 / 62', bar: { final: 100, current: 10, tick: 6 },
  ariaLabel: "Juin 2027 : 6 nuits réservées, l'an dernier à la même date 4, l'an dernier au final 62", ...o,
});

export const curveFixture = (o = {}) => ({
  from: '2026-04-06', to: '2027-12-31', today: '2026-12-07', stayFrom: '2027-01-01', // date-literal-ok: pure inputs
  points: [
    { date: '2026-04-06', current: 0, lastYear: 0 }, // date-literal-ok: pure inputs
    { date: '2026-12-07', current: 7, lastYear: 6 }, // date-literal-ok: pure inputs
    { date: '2027-12-31', current: null, lastYear: 8 }, // date-literal-ok: pure inputs
  ],
  finalLastYear: 8, finalLabel: '8', gap: { current: 7, lastYear: 6, label: '+1', tone: 'success' }, ...o,
});

export const answerFixture = (o = {}) => ({
  tone: 'success', title: "En avance sur l'an dernier à la même date", change: 16.7,
  text: "Au 7 déc. : 7 nuits réservées, contre 6 l'an dernier à la même date. L'an dernier a fini à 8 : déjà 88 % atteints.",
  notice: null, ...o,
});

export const paceFixture = (o = {}) => ({
  asOf: '2026-12-07', metric: 'nights', comparable: true, comparableFrom: '2027-04-13', // date-literal-ok: pure inputs
  horizon: { kind: 'fy', label: 'Exercice 2026-2027', from: '2026-10-01', to: '2027-09-30' }, // date-literal-ok: pure inputs
  horizons: [{ kind: 'fy', label: 'Exercice 2026-2027' }, { kind: 'rolling', label: '12 prochains mois' }],
  answer: answerFixture(), curve: curveFixture(), months: [rowFixture()],
  pickup: { last7: { current: 1, lastYear: 0 }, last30: { current: 2, lastYear: 3 } },
  ...o,
});

export const monthPaceFixture = (o = {}) => ({
  month: '2027-06', past: false, label: 'juin 2027',
  answer: answerFixture({ title: "En avance sur l'an dernier à la même date", change: 50, text: "Au 7 déc. : 6 nuits réservées, contre 4 l'an dernier à la même date. L'an dernier a fini à 6 : déjà 100 % atteints." }),
  curve: curveFixture({ stayFrom: '2027-06-01', to: '2027-06-30' }), ...o, // date-literal-ok: pure inputs
});
