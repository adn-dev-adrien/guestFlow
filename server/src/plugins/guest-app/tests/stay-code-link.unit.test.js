// specs/platforms/airbnb-scheduled-messages.md §4.1 — what `register` declares as the stay code link: `https://<guest host>/a/<code>`, or '' while the
// guest host is not set or the property is not in the app. The plugin registered on a recording context, its database an in-memory one.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');

const { enable, freshDb } = require('./guestAppFixtures');

function declared(stored) {
  const db = freshDb();
  const seen = { link: null };
  const noop = new Proxy(function noop() {}, { get: () => noop, apply: () => noop });
  const ctx = new Proxy({}, {
    get(_, key) {
      if (key === 'settings') return { declare: () => {}, get: (k) => (k in stored ? stored[k] : null) };
      if (key === 'stayCodeLink') return (provider) => { seen.link = provider; };
      if (key === 'db') return db;
      return noop;
    },
  });
  require('..').register(ctx);
  return { db, link: seen.link };
}

test('a property in the app gets the link carrying the code, whatever the code is', () => {
  const { db, link } = declared({ guestHost: 'sejour.example.test' });
  enable(null, db, 1);
  assert.equal(link.urlFor(1, '[Code de confirmation]'), 'https://sejour.example.test/a/[Code de confirmation]');
  assert.equal(link.urlFor(1, 'HMTEST1234'), 'https://sejour.example.test/a/HMTEST1234');
  assert.equal(link.hostSet(), true);
});

test('no link for a property that is not in the app, nor while the guest host is not set', () => {
  const inApp = declared({ guestHost: 'sejour.example.test' });
  enable(null, inApp.db, 1);
  assert.equal(inApp.link.urlFor(2, 'HMTEST1234'), '');
  const noHost = declared({});
  enable(null, noHost.db, 1);
  assert.equal(noHost.link.urlFor(1, 'HMTEST1234'), '');
  assert.equal(noHost.link.hostSet(), false);
});
