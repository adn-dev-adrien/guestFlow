/**
 * The arrival-time card and the words of the arrival hour (specs/guest-app/guest-app-arrival-time.md rules 1-4, 23-25, 38-39). Pure: the day, the stay's marks and
 * the guest's answer come in; every amount and hour arrives already decided by the server.
 */

const sdk = require('../sdk');
const { addDays } = require('./currentStay');

const { dayReached, dayPassed } = sdk.coreModule('stayClock');
const {
  dayLabel, priceLabel, timeLabel,
} = require('./orderLabels');

const CARD_LEAD_DAYS = 2;
const LATE_CLOSES_AT = '20:00';

/**
 * Early-late-booking rules 1, 3 — the card shows for the whole stay (the app opens it) until the later departure closes (the evening before the departure, 20:00) ;
 * nothing is changeable after it. `today`: the Paris date, `nowTime` the Paris `HH:MM`.
 */
function cardShows({
  startDate, endDate = null, today, nowTime = '00:00', validated = false,
}) {
  if (!startDate) return false;
  if (!endDate) return !validated && dayReached(addDays(startDate, -CARD_LEAD_DAYS), today) && !dayPassed(startDate, today);
  const eve = addDays(endDate, -1);
  if (dayReached(endDate, today)) return false;
  return !(dayReached(eve, today) && nowTime >= LATE_CLOSES_AT);
}

/**
 * Rule 4 — the arrival part of the card and the page goes once the arrival SAS is done, and on the eve of the departure for a stay of 2 nights or more (on a one-night stay
 * the eve is the arrival day: the arrival part stays until the SAS).
 */
const arrivalPartShows = ({
  startDate, endDate, today, validated,
}) => !validated && (addDays(startDate, 1) >= endDate || !dayReached(addDays(endDate, -1), today));

/** Rule 16 — « until J-2 before the arrival » (00:00 Paris): the refund window, true while today is before it. */
const refundableOn = ({ startDate, today }) => !dayReached(addDays(startDate, -CARD_LEAD_DAYS), today);

const longDate = (date, lang) => new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`));

const WORDS = Object.freeze({
  fr: Object.freeze({
    eyebrow: 'Vos horaires',
    chooseTitle: 'Arriver plus tôt ou partir plus tard ?',
    chooseDetail: (from, to) => `Arrivée dès ${from} · départ avant ${to}`,
    chooseAction: 'Choisir mes horaires',
    sayTitle: 'À quelle heure pensez-vous arriver ?',
    saidTitle: (from, to) => `Arrivée à ${from} · départ à ${to}`,
    plannedArrival: (time) => `Arrivée prévue à ${time}`,
    saidAction: 'Modifier',
    departureTitle: (to) => `Départ à ${to}`,
    departureAction: 'Partir plus tard ?',
    pendingTitle: (time) => `Arrivée à ${time} en attente de paiement`,
    pendingAction: 'Reprendre le paiement',
    availableFrom: (time) => `Arrivée possible à partir de ${time} ce jour-là`,
    availableUntil: (time) => `Départ possible jusqu’à ${time} ce jour-là`,
    departureClosed: 'Pour partir plus tard, voyez-le avec l’équipe.',
    fullNightLocked: (time) => `Arrivée dès ${time} · nuit précédente réservée`,
    refundable: (date) => `Annulable et remboursable jusqu’au ${date} ; ensuite, plus de remboursement.`,
    nonRefundable: 'Non remboursable',
    footnote: 'Pour être sûr d’arriver plus tôt ou de partir plus tard, réservez-le ici. Sinon, c’est parfois possible gratuitement selon les séjours avant et après le vôtre : voyez-le avec l’équipe quelques jours avant votre arrivée.',
    surcharge: (amount) => `+ ${amount}`,
    lower: (amount) => `− ${amount}`,
    fullNightSuffix: 'nuit précédente',
    included: 'Incluse',
    booked: 'Déjà réservée',
    arrivalTitle: 'Arrivée',
    departureHead: 'Départ',
  }),
  en: Object.freeze({
    eyebrow: 'Your times',
    chooseTitle: 'Arrive earlier or leave later?',
    chooseDetail: (from, to) => `Arrival from ${from} · departure before ${to}`,
    chooseAction: 'Choose my times',
    sayTitle: 'What time do you expect to arrive?',
    saidTitle: (from, to) => `Arrival ${from} · departure ${to}`,
    plannedArrival: (time) => `Arrival planned at ${time}`,
    saidAction: 'Change',
    departureTitle: (to) => `Departure ${to}`,
    departureAction: 'Leave later?',
    pendingTitle: (time) => `Arrival at ${time} awaiting payment`,
    pendingAction: 'Resume payment',
    availableFrom: (time) => `Arrival possible from ${time} that day`,
    availableUntil: (time) => `Departure possible until ${time} that day`,
    departureClosed: 'To leave later, please check with the team.',
    fullNightLocked: (time) => `Arrival from ${time} · previous night booked`,
    refundable: (date) => `Cancellable and refundable until ${date}; after that, no refund.`,
    nonRefundable: 'Non-refundable',
    footnote: 'To be sure to arrive earlier or leave later, book it here. Otherwise it is sometimes possible free of charge, depending on the stays before and after yours: check with the team a few days before your arrival.',
    surcharge: (amount) => `+ ${amount}`,
    lower: (amount) => `− ${amount}`,
    fullNightSuffix: 'previous night',
    included: 'Included',
    booked: 'Already booked',
    arrivalTitle: 'Arrival',
    departureHead: 'Departure',
  }),
});

const wordsOf = (lang) => WORDS[lang] || WORDS.fr;

/**
 * Rules 2-4 — the card: « choose » (nothing said yet, before J-2), « say » (from J-2, the planning needs the hour), « said » (the fiche's hours), « departure » (the arrival part gone)
 * or « pending » (a card payment awaited). `closable`: a cross hides it on the device until J-2 (rule 3).
 */
function cardView({
  answered, time, checkOutTime = null, startDate, pending = null, arrivalPart = true, departureOpen = true, refundable = false, lang = 'fr',
}) {
  const W = wordsOf(lang);
  const shown = timeLabel(time, lang);
  const out = timeLabel(checkOutTime || '10:00', lang);
  const detail = dayLabel(startDate, lang);
  const base = {
    eyebrow: W.eyebrow, time, checkOutTime, startDate, closable: false,
  };
  if (pending) {
    return {
      ...base, state: 'pending', title: W.pendingTitle(timeLabel(pending.time, lang)), detail, pending: { orderId: pending.orderId, paymentUrl: pending.paymentUrl || null }, action: { key: 'resume', label: W.pendingAction },
    };
  }
  if (!arrivalPart) {
    return {
      ...base, state: 'departure', title: W.departureTitle(out), detail: null, action: departureOpen ? { key: 'change', label: W.departureAction } : null,
    };
  }
  if (answered) {
    return {
      ...base, state: 'said', title: W.saidTitle(shown, out), detail, action: { key: 'change', label: W.saidAction },
    };
  }
  if (refundable) {
    return {
      ...base, state: 'choose', title: W.chooseTitle, detail: W.chooseDetail(shown, out), closable: true, action: { key: 'say', label: W.chooseAction },
    };
  }
  return {
    ...base, state: 'say', title: W.sayTitle, detail, action: { key: 'say', label: W.chooseAction },
  };
}

/** Rules 6-9 — one hour of a picker as the page renders it; `owedCents` is what choosing it adds NOW (the difference). */
function timeView(entry, lang = 'fr', { billedCents = 0, refundable = false } = {}) {
  const W = wordsOf(lang);
  const owed = Math.max(0, Number(entry.owedCents) || 0) / 100;
  const full = Math.max(0, Number(entry.surchargeCents) || 0) / 100;
  const included = entry.state === 'included' && full === 0;
  let priceText = null;
  if (owed > 0) priceText = `${W.surcharge(priceLabel(owed, lang))}${entry.fullNight ? ` · ${W.fullNightSuffix}` : ''}`;
  else if (full > 0 && entry.current) priceText = W.booked;
  // A paying hour cheaper than the booked one: what goes back while the lowering is refundable (rule 16), no price after.
  else if (full > 0) priceText = refundable && billedCents / 100 > full ? W.lower(priceLabel(billedCents / 100 - full, lang)) : null;
  else if (included || entry.state === 'early' || entry.state === 'late') priceText = W.included;
  return {
    time: entry.time,
    label: timeLabel(entry.time, lang),
    state: entry.state,
    included: owed === 0 && full === 0,
    fullNight: Boolean(entry.fullNight),
    current: Boolean(entry.current),
    surcharge: owed,
    surchargeLabel: owed > 0 ? W.surcharge(priceLabel(owed, lang)) : null,
    priceLabel: priceText,
    fullSurcharge: full,
  };
}

/** Rules 23-25, 38-39 — the staff's push, in French: « Claire Morel · sam. 5 déc. · 16 h → 18 h · Supplément 48,33 € · payé · Bain 17 h → 18 h ». A bath moved alone (guest-bath-session-move rule 13): « Séance déplacée — L'Estiva », « Claire Morel · sam. 5 déc. 18 h → dim. 6 déc. 10 h · Bain en chauffe ». */
function pushOf({
  lodging, name, startDate, endDate = null, from, to, first = false, surchargeCents = 0, settled = null, shifts = [], unmoved = [], bathOnly = false, departure = null, arrivalCents = null,
}) {
  const clock = (s) => `${dayLabel(s.date)} ${timeLabel(s.start)} → ${s.toDate && s.toDate !== s.date ? `${dayLabel(s.toDate)} ` : ''}${timeLabel(s.to)}`;
  const heating = shifts.some((s) => s.heating) ? 'Bain en chauffe' : null;
  const money = surchargeCents > 0 ? [`Supplément ${priceLabel(surchargeCents / 100)}`, settled === 'card' ? 'payé' : 'sur la note'] : [];
  if (bathOnly) {
    return { title: `Séance déplacée — ${lodging}`, body: [name, ...shifts.map(clock), heating, ...money].filter(Boolean).join(' · ') };
  }
  // Early-late-booking rule 21 — a departure hour in the same save: one line per hour changed, each with its own supplement.
  if (departure) {
    const why = (cents) => (cents > 0 ? [`Supplément ${priceLabel(cents / 100)}`, settled === 'card' ? 'payé' : 'sur la note'] : []);
    const arrivalOwed = arrivalCents == null ? surchargeCents - departure.surchargeCents : arrivalCents;
    const lines = [
      ...(from !== to ? [[dayLabel(startDate), `arrivée ${timeLabel(from)} → ${timeLabel(to)}`, ...why(arrivalOwed)]] : []),
      ...(departure.from !== departure.to ? [[dayLabel(departure.date || endDate), `départ ${timeLabel(departure.from)} → ${timeLabel(departure.to)}`, ...why(departure.surchargeCents)]] : []),
    ].map((line) => line.join(' · '));
    shifts.forEach((s) => lines.push(`Bain ${timeLabel(s.start)} → ${s.toDate && s.toDate !== s.date ? `${dayLabel(s.toDate)} ` : ''}${timeLabel(s.to)}`));
    if (heating) lines.push(heating);
    return { title: `Heures d’arrivée et de départ — ${lodging}`, body: [name, ...lines].filter(Boolean).join('\n') };
  }
  const parts = [name, dayLabel(startDate), from === to ? (first ? `Arrivée confirmée à ${timeLabel(to)}` : null) : `${timeLabel(from)} → ${timeLabel(to)}`, ...money];
  shifts.forEach((s) => parts.push(`Bain ${timeLabel(s.start)} → ${s.toDate && s.toDate !== s.date ? `${dayLabel(s.toDate)} ` : ''}${timeLabel(s.to)}`));
  if (heating) parts.push(heating);
  unmoved.forEach((s) => parts.push(`Bain à ${timeLabel(s.start)} non déplacé`));
  return { title: `Heure d’arrivée — ${lodging}`, body: parts.filter(Boolean).join(' · ') };
}

module.exports = {
  CARD_LEAD_DAYS, LATE_CLOSES_AT, arrivalPartShows, cardShows, cardView, longDate, pushOf, refundableOn, timeView, wordsOf,
};
