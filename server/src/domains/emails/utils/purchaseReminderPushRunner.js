/**
 * The purchase reminder pass (specs/options/option-purchase-reminder.md rules 7-12): the flagged option lines of the stays and of the plugins'
 * sessions, due from 09:00 two days before their day, one push per booking and day naming the articles not announced yet.
 *
 * No « first run » silence, unlike the arrivals: a reminder lost to a restart is a board nobody buys, and the log already prevents repeats.
 */

const { localIsoDate, localHourMinute } = require('../../../shared/localDate');
const { weekdayLabel } = require('../../../shared/dateFr');
const { addDaysToIsoDate } = require('../../pricing/utils/devisHelpers');
const { runScheduledPushPass } = require('./scheduledPushPass');

const SEND_AT = '09:00';

function dayLabel(date, today) {
  if (date === today) return 'aujourd’hui';
  if (date === addDaysToIsoDate(today, 1)) return 'demain';
  return `${weekdayLabel(date).split(' ')[0]} ${date.slice(8, 10)}/${date.slice(5, 7)}`;
}

async function runPurchaseReminderPush({ linesModel, optionsModel, logModel, optionPurchases, pushService, now = new Date(), logger = console } = {}) {
  const today = localIsoDate(now);
  const to = addDaysToIsoDate(today, localHourMinute(now) >= SEND_AT ? 2 : 1);
  const titles = new Map(optionsModel.purchaseReminderOptions().map((option) => [Number(option.id), option.title]));
  if (!titles.size) return { sent: 0, stamped: 0 };

  const bookings = new Map();
  for (const line of [...linesModel.dueLines({ from: today, to }), ...optionPurchases({ from: today, to })]) {
    const optionId = Number(line.optionId);
    if (!titles.has(optionId) || !(line.quantity > 0) || line.date < today || line.date > to || logModel.has(line, optionId, line.logDate || line.date)) continue;
    const id = `${line.source}-${line.key}-${line.date}`;
    if (!bookings.has(id)) bookings.set(id, { id, line, articles: new Map(), places: new Set() });
    const { articles, places } = bookings.get(id);
    if (line.place) places.add(line.place);
    const article = articles.get(optionId) || { quantity: 0, logDate: line.logDate || line.date };
    articles.set(optionId, { ...article, quantity: article.quantity + Number(line.quantity) });
  }

  const events = [...bookings.values()].map(({ id, line, articles, places }) => {
    const list = [...articles].map(([optionId, { quantity }]) => `${titles.get(optionId)} × ${quantity}`).sort((a, b) => a.localeCompare(b, 'fr'));
    return {
      pref: 'purchaseReminder',
      label: id,
      payload: {
        title: `À acheter pour ${dayLabel(line.date, today)}`,
        body: `${list.join(', ')} — ${[line.client, [...places].join(' + ')].filter(Boolean).join(' · ')}`,
        url: line.url,
        // The articles are part of the tag: a later addition must not replace the first notification on the phone.
        tag: `guestflow-purchase-${id}-${[...articles.keys()].join('-')}`,
      },
      stamp: () => articles.forEach(({ logDate }, optionId) => logModel.add(line, optionId, logDate)),
    };
  });

  // Rule 9: a send that reached no device is not logged, so the next pass tries again. Nobody subscribed is not a failure.
  const reachingService = {
    sendToPref: async (pref, payload) => {
      const result = await pushService.sendToPref(pref, payload);
      if (result && !result.sent && (result.failed > 0 || result.error)) throw new Error('no device reached, retried at the next pass');
      return result;
    },
  };
  return runScheduledPushPass({ pushService: reachingService, events, logger, logPrefix: '[purchaseReminderPush]' });
}

module.exports = { runPurchaseReminderPush };
