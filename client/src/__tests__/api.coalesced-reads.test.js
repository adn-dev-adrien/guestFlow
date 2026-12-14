// specs/tech/inte-performance.md rule 8 — identical GETs in flight are one request; a write never lets a
// later read join an earlier one.
import { vi } from 'vitest';
import { catalogueApi } from '../services/catalogueApi';
import { reservationsApi } from '../services/reservationsApi';
import { settingsApi } from '../services/settingsApi';

const json = (body) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });

beforeEach(() => { vi.stubGlobal('fetch', vi.fn()); });
afterEach(() => { vi.unstubAllGlobals(); });

test('rule 8: two reads of the same path in the same tick send one request', async () => {
  fetch.mockImplementation(() => json([{ id: 1 }]));
  const [a, b] = await Promise.all([catalogueApi.getProperties(), catalogueApi.getProperties()]);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(a).toEqual([{ id: 1 }]);
  expect(b).toEqual([{ id: 1 }]);
});

test('rule 8: each caller gets its own copy, so one mutating it does not change the other', async () => {
  fetch.mockImplementation(() => json([{ id: 1 }]));
  const [a, b] = await Promise.all([catalogueApi.getProperties(), catalogueApi.getProperties()]);
  a[0].id = 99;
  expect(b[0].id).toBe(1);
});

test('rule 8: a read after the first settled is a new request', async () => {
  fetch.mockImplementation(() => json([]));
  await catalogueApi.getProperties();
  await catalogueApi.getProperties();
  expect(fetch).toHaveBeenCalledTimes(2);
});

test('rule 8: different paths are different requests', async () => {
  fetch.mockImplementation(() => json([]));
  await Promise.all([catalogueApi.getProperties(), settingsApi.getSystemVersion()]);
  expect(fetch).toHaveBeenCalledTimes(2);
});

test('rule 8: a write empties the table, the read after it does not join the read before it', async () => {
  let release;
  fetch.mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve({ ok: true, status: 200, json: () => Promise.resolve(['old']) }); }));
  const before = catalogueApi.getProperties();
  fetch.mockImplementationOnce(() => json({}));
  await settingsApi.changePassword('a', 'b');
  fetch.mockImplementationOnce(() => json(['new']));
  const after = await catalogueApi.getProperties();
  release();
  expect(after).toEqual(['new']);
  expect(await before).toEqual(['old']);
  expect(fetch).toHaveBeenCalledTimes(3);
});

test('rule 8: a failed read rejects every caller and is not remembered', async () => {
  fetch.mockImplementationOnce(() => Promise.resolve({ ok: false, status: 500, statusText: 'x', json: () => Promise.resolve({ error: 'boom' }) }));
  const results = await Promise.allSettled([catalogueApi.getProperties(), catalogueApi.getProperties()]);
  expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected']);
  fetch.mockImplementationOnce(() => json(['ok']));
  expect(await catalogueApi.getProperties()).toEqual(['ok']);
});

test('rule 8: a read started after the write settled does not join a read started before it committed', async () => {
  let releaseRead; let releaseWrite;
  fetch.mockImplementationOnce(() => new Promise((resolve) => { releaseRead = () => resolve({ ok: true, status: 200, json: () => Promise.resolve(['old']) }); }));
  const before = catalogueApi.getProperties();
  fetch.mockImplementationOnce(() => new Promise((resolve) => { releaseWrite = () => resolve({ ok: true, status: 200, json: () => Promise.resolve({}) }); }));
  const write = settingsApi.changePassword('a', 'b');
  // A read joins the old one while the write is in flight (it started before the write; same table entry is gone, so it is new).
  fetch.mockImplementationOnce(() => json(['during']));
  const during = catalogueApi.getProperties();
  releaseWrite();
  await write;
  fetch.mockImplementationOnce(() => json(['after']));
  const after = await catalogueApi.getProperties();
  releaseRead();
  expect(await before).toEqual(['old']);
  expect(await during).toEqual(['during']);
  expect(after).toEqual(['after']);
  expect(fetch).toHaveBeenCalledTimes(4);
});

test('rule 8: a computation POST (readOnly) does not reset the table, a real write does', async () => {
  let release;
  fetch.mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve({ ok: true, status: 200, json: () => Promise.resolve([1]) }); }));
  const first = catalogueApi.getProperties();
  fetch.mockImplementationOnce(() => json({ total: 1 }));
  await reservationsApi.calculatePrice({});
  const second = catalogueApi.getProperties();
  release();
  await Promise.all([first, second]);
  expect(fetch).toHaveBeenCalledTimes(2);
});
