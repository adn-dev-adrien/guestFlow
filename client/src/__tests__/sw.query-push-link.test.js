// specs/guest-app/guest-app-ev-charging.md rule 13b — a push address with a query (`/?prise-ve=1`) reuses the open GuestFlow tab, query kept.
import fs from 'node:fs';
import path from 'node:path';

const SOURCE = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'sw.js'), 'utf8');

test('the open tab is navigated to the address with its query and focused', async () => {
  const handlers = {};
  const tab = { navigate: vi.fn().mockResolvedValue(undefined), focus: vi.fn().mockResolvedValue(undefined) };
  const self = {
    location: { origin: 'https://gf.example.test' },
    addEventListener: (name, fn) => { handlers[name] = fn; },
    clients: { matchAll: vi.fn().mockResolvedValue([tab]), openWindow: vi.fn(), claim: vi.fn() },
  };
  new Function('self', SOURCE)(self); // eslint-disable-line no-new-func
  let pending;
  handlers.notificationclick({ notification: { close: vi.fn(), data: { url: '/?prise-ve=1' } }, waitUntil: (p) => { pending = p; } });
  await pending;
  expect(tab.navigate).toHaveBeenCalledWith('/?prise-ve=1');
  expect(tab.focus).toHaveBeenCalled();
  expect(self.clients.openWindow).not.toHaveBeenCalled();
});
