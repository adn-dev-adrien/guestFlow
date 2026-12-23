// specs/platforms/airbnb-contact-userscript.md rules 1–2 — the public door authenticates itself before reading anything,
// is rate-limited and size-limited, and never logs the page; an inactive plugin answers 404.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const express = require('express');

const sdk = require('../../sdk');
const requirePlugin = require('../../hostSupport/requirePlugin');

const SECRET = 's3cret-value';
const accept = (body) => (typeof body.text !== 'string' || !/^[A-Z0-9]{10}$/.test(String(body.code)) ? null : { code: body.code, text: body.text, manageText: String(body.manageText || '') });

async function serve({ live = true, perMinute = 100, handlePage = () => ({ status: 'applied', message: 'ok' }), log } = {}) {
  const app = express();
  app.use(express.json({ limit: '256kb', verify: (req, _res, buf) => { req.rawBody = buf; } }));
  app.use('/public/airbnb-intake', requirePlugin('airbnb-intake', { isActive: () => live }),
    sdk.pageIntake.publicRouter({ secret: () => SECRET, header: 'X-Airbnb-Intake-Key', accept, handlePage, perMinute, log }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/public/airbnb-intake/page`;
  const post = (body, headers = { 'X-Airbnb-Intake-Key': SECRET }) => fetch(base, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  return { post, close: () => new Promise((resolve) => server.close(resolve)) };
}

const PAGE = { v: 1, code: 'HMN2HQHJAQ', text: 'Code de confirmation', manageText: '' };

test('rule 2: the right secret reaches the handler and its answer comes back', async () => {
  const s = await serve({ handlePage: (page) => ({ status: 'applied', message: `code ${page.code}` }) });
  const res = await s.post(PAGE);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: 'applied', message: 'code HMN2HQHJAQ' });
  await s.close();
});

test('rule 2: a wrong or missing secret is a bare 401 and the handler is never called', async () => {
  let called = 0;
  const s = await serve({ handlePage: () => { called += 1; return {}; } });
  for (const headers of [{ 'X-Airbnb-Intake-Key': 'nope' }, { 'X-Booking-Intake-Key': SECRET }, {}]) {
    const res = await s.post(PAGE, headers);
    assert.equal(res.status, 401);
    assert.deepEqual(await res.json(), { error: 'UNAUTHORIZED' });
  }
  assert.equal(called, 0);
  await s.close();
});

test('rule 1: an inactive plugin answers 404 before the secret is read', async () => {
  const s = await serve({ live: false });
  assert.equal((await s.post(PAGE)).status, 404);
  await s.close();
});

test('rule 2: an incomplete request is a 400', async () => {
  const s = await serve();
  assert.equal((await s.post({ v: 1, code: 'bad', text: 'x' })).status, 400);
  await s.close();
});

test('rule 2: 30 requests a minute, counted before the secret is checked', async () => {
  const s = await serve({ perMinute: 3 });
  const statuses = [];
  for (let i = 0; i < 5; i += 1) statuses.push((await s.post(PAGE, { 'X-Airbnb-Intake-Key': 'guess' })).status);
  assert.deepEqual(statuses, [401, 401, 401, 429, 429]);
  assert.equal(sdk.pageIntake.REQUESTS_PER_MINUTE, 30);
  await s.close();
});

test('rule 2: a page over 128 kB is refused with 413', async () => {
  const s = await serve();
  const res = await s.post({ ...PAGE, text: 'x'.repeat(sdk.pageIntake.MAX_PAGE_BYTES + 10) });
  assert.equal(res.status, 413);
  await s.close();
});

test('rule 2: a failing handler answers 500 without echoing the page in the log', async () => {
  const lines = [];
  const s = await serve({ handlePage: () => { throw new Error('boom'); }, log: (l) => lines.push(l) });
  const res = await s.post({ ...PAGE, text: 'PRIVATE PAGE TEXT' });
  assert.equal(res.status, 500);
  assert.deepEqual(lines, ['intake failed: boom']);
  await s.close();
});
