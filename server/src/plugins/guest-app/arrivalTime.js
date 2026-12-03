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

/**
 * Rules 1-2 — the card shows from J-2 00:00 (Paris) until the arrival is validated, and goes the day after the arrival day. `today`: the Paris date.
 */
function cardShows({
  startDate, today, validated = false,
}) {
  if (!startDate || validated) return false;
  return dayReached(addDays(startDate, -CARD_LEAD_DAYS), today) && !dayPassed(startDate, today);
}

const WORDS = Object.freeze({
  fr: Object.freeze({
    eyebrow: 'Votre arrivée',
    sayTitle: 'À quelle heure arrivez-vous ?',
    sayAction: 'Indiquer l’heure',
    saidTitle: (time) => `Arrivée prévue à ${time}`,
    saidAction: 'Changer l’heure',
    pendingTitle: (time) => `Arrivée à ${time} en attente de paiement`,
    pendingAction: 'Reprendre le paiement',
    availableFrom: (time) => `Logement disponible à partir de ${time} ce jour-là`,
    nonRefundable: 'Supplément non remboursable, même en cas d’arrivée plus tardive.',
    surcharge: (amount) => `+ ${amount}`,
    included: 'Inclus',
  }),
  en: Object.freeze({
    eyebrow: 'Your arrival',
    sayTitle: 'What time are you arriving?',
    sayAction: 'Set the time',
    saidTitle: (time) => `Arrival planned at ${time}`,
    saidAction: 'Change the time',
    pendingTitle: (time) => `Arrival at ${time} awaiting payment`,
    pendingAction: 'Resume payment',
    availableFrom: (time) => `Lodging available from ${time} that day`,
    nonRefundable: 'The surcharge is non-refundable, even for a later arrival.',
    surcharge: (amount) => `+ ${amount}`,
    included: 'Included',
  }),
});

const wordsOf = (lang) => WORDS[lang] || WORDS.fr;

/** Rule 3 — the card: « to say » (never answered), « said » (the fiche's hour), or « pending » (a card payment awaited). */
function cardView({
  answered, time, startDate, pending = null, lang = 'fr',
}) {
  const W = wordsOf(lang);
  const shown = timeLabel(time, lang);
  const detail = dayLabel(startDate, lang);
  if (pending) {
    return {
      state: 'pending', eyebrow: W.eyebrow, title: W.pendingTitle(timeLabel(pending.time, lang)), detail, time, pending: { orderId: pending.orderId, paymentUrl: pending.paymentUrl || null }, action: { key: 'resume', label: W.pendingAction },
    };
  }
  if (answered) {
    return {
      state: 'said', eyebrow: W.eyebrow, title: W.saidTitle(shown), detail, time, action: { key: 'change', label: W.saidAction },
    };
  }
  return {
    state: 'say', eyebrow: W.eyebrow, title: W.sayTitle, detail, time, action: { key: 'say', label: W.sayAction },
  };
}

/** Rule 5 — one time of the list as the sheet renders it; `owedCents` is what choosing it adds NOW (the difference). */
function timeView(entry, lang = 'fr') {
  const owed = Math.max(0, Number(entry.owedCents) || 0) / 100;
  return {
    time: entry.time,
    label: timeLabel(entry.time, lang),
    state: entry.state,
    surcharge: owed,
    surchargeLabel: owed > 0 ? wordsOf(lang).surcharge(priceLabel(owed, lang)) : null,
    fullSurcharge: Math.max(0, Number(entry.surchargeCents) || 0) / 100,
  };
}

/** Rules 23-25, 38-39 — the staff's push, in French: « Claire Morel · sam. 5 déc. · 16 h → 18 h · Supplément 48,33 € · payé · Bain 17 h → 18 h ». A bath moved alone (guest-bath-session-move rule 13): « Séance déplacée — L'Estiva », « Claire Morel · sam. 5 déc. 18 h → dim. 6 déc. 10 h · Bain en chauffe ». */
function pushOf({
  lodging, name, startDate, from, to, first = false, surchargeCents = 0, settled = null, shifts = [], unmoved = [], bathOnly = false,
}) {
  const clock = (s) => `${dayLabel(s.date)} ${timeLabel(s.start)} → ${s.toDate && s.toDate !== s.date ? `${dayLabel(s.toDate)} ` : ''}${timeLabel(s.to)}`;
  const heating = shifts.some((s) => s.heating) ? 'Bain en chauffe' : null;
  const money = surchargeCents > 0 ? [`Supplément ${priceLabel(surchargeCents / 100)}`, settled === 'card' ? 'payé' : 'sur la note'] : [];
  if (bathOnly) {
    return { title: `Séance déplacée — ${lodging}`, body: [name, ...shifts.map(clock), heating, ...money].filter(Boolean).join(' · ') };
  }
  if (first && from === to) {
    return { title: `Heure d’arrivée — ${lodging}`, body: [name, dayLabel(startDate), `Arrivée confirmée à ${timeLabel(to)}`].filter(Boolean).join(' · ') };
  }
  const parts = [name, dayLabel(startDate), from === to ? null : `${timeLabel(from)} → ${timeLabel(to)}`, ...money];
  shifts.forEach((s) => parts.push(`Bain ${timeLabel(s.start)} → ${s.toDate && s.toDate !== s.date ? `${dayLabel(s.toDate)} ` : ''}${timeLabel(s.to)}`));
  if (heating) parts.push(heating);
  unmoved.forEach((s) => parts.push(`Bain à ${timeLabel(s.start)} non déplacé`));
  return { title: `Heure d’arrivée — ${lodging}`, body: parts.filter(Boolean).join(' · ') };
}

module.exports = {
  CARD_LEAD_DAYS, cardShows, cardView, pushOf, timeView, wordsOf,
};
