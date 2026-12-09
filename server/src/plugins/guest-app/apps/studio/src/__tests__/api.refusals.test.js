// specs/guest-app/guest-app-studio-subject-interface.md §4.3, rule 11 — the generic routes: a refused save answers `422 { message, errors }`, which reaches the screen with
// its errors by field path; a composite field's operation is `POST …/fields/:field/ops/:op` (JSON, or the upload's multipart); the address carries the subject's type and id.
import {
  afterEach, describe, expect, it, vi,
} from 'vitest';
import { api } from '../services/api';

const answer = (status, body) => ({ ok: status < 400, status, json: async () => body });
const refusal = async (call) => { try { await call(); } catch (e) { return e; } throw new Error('expected a refusal'); };

afterEach(() => { vi.unstubAllGlobals(); });

describe('studio api — the generic routes', () => {
  it('a refused save carries the server\'s message and its errors by path', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(answer(422, { message: 'Nom : à renseigner.', errors: { 'contacts.0.name': 'Nom : à renseigner.' } })));
    const e = await refusal(() => api.saveScreen({ type: 'lodging', id: '2' }, 'infos', { contacts: [{}] }));
    expect(e.message).toBe('Nom : à renseigner.');
    expect(e.status).toBe(422);
    expect(e.errors).toEqual({ 'contacts.0.name': 'Nom : à renseigner.' });
  });

  it('a screen is read and saved at /studio/subjects/:type/:id/screens/:screen, a field\'s operation at …/fields/:field/ops/:op', async () => {
    const fetchMock = vi.fn().mockResolvedValue(answer(200, {}));
    vi.stubGlobal('fetch', fetchMock);
    await api.screen({ type: 'establishment', id: 'main' }, 'service');
    await api.saveScreen({ type: 'lodging', id: '2' }, 'modules', { modules: [] });
    await api.op({ type: 'lodging', id: '2' }, 'booklet', 'publish', {});
    const urls = fetchMock.mock.calls.map(([url, init]) => `${init.method || 'GET'} ${url}`);
    expect(urls).toEqual([
      'GET /api/guest-app/studio/subjects/establishment/main/screens/service',
      'PUT /api/guest-app/studio/subjects/lodging/2/screens/modules',
      'POST /api/guest-app/studio/subjects/lodging/2/fields/booklet/ops/publish',
    ]);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ values: { modules: [] } });
  });

  it('an upload goes as multipart, with no content type of its own', async () => {
    const fetchMock = vi.fn().mockResolvedValue(answer(200, { media: {} }));
    vi.stubGlobal('fetch', fetchMock);
    const form = new FormData();
    form.append('file', new Blob(['x']), 'a.png');
    await api.op({ type: 'lodging', id: '2' }, 'heroMediaId', 'upload', form);
    const [, init] = fetchMock.mock.calls[0];
    expect(init.body).toBe(form);
    expect(init.headers).toEqual({});
  });

  it('a refused place keeps its code and its errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(answer(422, { code: 'INVALID_PLACE', message: 'Corrigez les champs signalés.', errors: { 'places.position': 'Position non reconnue.' } })));
    const e = await refusal(() => api.op({ type: 'establishment', id: 'main' }, 'places', 'create', { place: {} }));
    expect(e.code).toBe('INVALID_PLACE');
    expect(e.errors['places.position']).toBe('Position non reconnue.');
  });
});
