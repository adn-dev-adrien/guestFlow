// specs/platforms/ical-date-change-auto-approval.md rule 10 — a push that carries a platform URL opens it with `clients.openWindow`;
// the open GuestFlow tab is never navigated away. A GuestFlow path still reuses the open tab, as before.
import fs from 'node:fs';
import path from 'node:path';

const SOURCE = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'sw.js'), 'utf8');

function loadWorker() {
  const handlers = {};
  const tab = { navigate: vi.fn().mockResolvedValue(undefined), focus: vi.fn().mockResolvedValue(undefined) };
  const self = {
    location: { origin: 'https://gf.example.test' },
    addEventListener: (name, fn) => { handlers[name] = fn; },
    clients: { matchAll: vi.fn().mockResolvedValue([tab]), openWindow: vi.fn().mockResolvedValue(undefined), claim: vi.fn() },
  };
  new Function('self', SOURCE)(self); // eslint-disable-line no-new-func
  return { handlers, self, tab };
}

async function click(url) {
  const { handlers, self, tab } = loadWorker();
  let pending;
  handlers.notificationclick({ notification: { close: vi.fn(), data: { url } }, waitUntil: (p) => { pending = p; } });
  await pending;
  return { self, tab };
}

test('rule 10: a platform URL opens in a window of its own and leaves the GuestFlow tab where it is', async () => {
  const url = 'https://admin.booking.com/hotel/hoteladmin/extranet_ng/manage/booking.html?hotel_id=1&res_id=2';
  const { self, tab } = await click(url);
  expect(self.clients.openWindow).toHaveBeenCalledWith(url);
  expect(tab.navigate).not.toHaveBeenCalled();
  expect(tab.focus).not.toHaveBeenCalled();
});

test('rule 10: a GuestFlow path still reuses the open tab', async () => {
  const { self, tab } = await click('/reservations/42');
  expect(tab.navigate).toHaveBeenCalledWith('/reservations/42');
  expect(tab.focus).toHaveBeenCalled();
  expect(self.clients.openWindow).not.toHaveBeenCalled();
});

test('rule 10: an absolute URL of GuestFlow itself is not external', async () => {
  const { self, tab } = await click('https://gf.example.test/reservations/42');
  expect(tab.navigate).toHaveBeenCalled();
  expect(self.clients.openWindow).not.toHaveBeenCalled();
});
