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
const KEPT_DAYS = 60;

function dayLabel(date, today) {
  if (date === today) return 'aujourd’hui';
  if (date === addDaysToIsoDate(today, 1)) return 'demain';
  return `${weekdayLabel(date).split(' ')[0]} ${date.slice(8, 10)}/${date.slice(5, 7)}`;
}

async function runPurchaseReminderPush({ linesModel, optionsModel, logModel, optionPurchases, pushService, now = new Date(), logger = console } = {}) {
  const today = localIsoDate(now);
  const to = addDaysToIsoDate(today, localHourMinute(now) >= SEND_AT ? 2 : 1);
  logModel.pruneBefore(addDaysToIsoDate(today, -KEPT_DAYS));
  const titles = new Map(optionsModel.purchaseReminderOptions().map((option) => [Number(option.id), option.title]));
  if (!titles.size) return { sent: 0, stamped: 0 };

  const bookings = new Map();
  for (const line of [...linesModel.dueLines({ from: today, to }), ...optionPurchases({ from: today, to })]) {
    const optionId = Number(line.optionId);
    if (!titles.has(optionId) || !(line.quantity > 0) || line.date < today || line.date > to || logModel.has(line, optionId, line.date)) continue;
    const id = `${line.source}-${line.key}-${line.date}`;
    if (!bookings.has(id)) bookings.set(id, { id, line, articles: new Map() });
    const { articles } = bookings.get(id);
    articles.set(optionId, (articles.get(optionId) || 0) + Number(line.quantity));
  }

  const events = [...bookings.values()].map(({ id, line, articles }) => {
    const list = [...articles].map(([optionId, quantity]) => `${titles.get(optionId)} × ${quantity}`).sort((a, b) => a.localeCompare(b, 'fr'));
    return {
      pref: 'purchaseReminder',
      label: id,
      payload: {
        title: `À acheter pour ${dayLabel(line.date, today)}`,
        body: `${list.join(', ')} — ${[line.client, line.place].filter(Boolean).join(' · ')}`,
        url: line.url,
        // The articles are part of the tag: a later addition must not replace the first notification on the phone.
        tag: `guestflow-purchase-${id}-${[...articles.keys()].join('-')}`,
      },
      stamp: () => [...articles.keys()].forEach((optionId) => logModel.add(line, optionId, line.date)),
    };
  });

  return runScheduledPushPass({ pushService, events, logger, logPrefix: '[purchaseReminderPush]' });
}

module.exports = { runPurchaseReminderPush };
