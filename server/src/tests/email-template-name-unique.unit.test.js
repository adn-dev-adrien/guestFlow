// specs/emails/guest-email-texts-made-simple.md rule 44 (loop 2 round 2, emails-c3) — one name per e-mail: the name every page prints is never another e-mail's, so two rows never read alike
// (create and update refuse a duplicate with 409 NAME_TAKEN; a shipped e-mail keeps its own name whatever `name` holds).
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildController } = require('../domains/emails/controllers/emailTemplatesController');
const { displayNameOf } = require('../domains/emails/utils/emailTimeline');

const res = () => ({
  statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; },
});

function fakeModel(initial) {
  let next = 1;
  const rows = initial.map((r) => ({ id: next++, ...r }));
  return {
    list: () => rows,
    findById: (id) => rows.find((r) => Number(r.id) === Number(id)),
    insert: (p) => { const r = { id: next++, stableKey: null, ...p }; rows.push(r); return r; },
    update: (id, p) => {
      const r = rows.find((x) => Number(x.id) === Number(id));
      for (const k of Object.keys(p)) if (p[k] !== undefined) r[k] = p[k];
      return r;
    },
  };
}

const SHIPPED = { stableKey: 'arrival_reminder_7d', name: 'Rappel J-7', subject: 's', body: 'b', dayOffset: -7, sendMode: 'manual', enabled: 1 };
const payload = (name) => ({
  name, subject: 's', body: 'b', dayOffset: -3, sendMode: 'manual', enabled: true,
});
const controllerOf = (rows) => buildController(fakeModel(rows), null, { isLive: () => true });
const NAME = displayNameOf(SHIPPED);

test('rule 44 — create refuses the name a shipped e-mail prints (the shipped name, not its stored one), case and spaces apart', () => {
  const controller = controllerOf([SHIPPED]);
  for (const name of [NAME, `  ${NAME.toUpperCase()} `]) {
    const response = res();
    controller.create({ body: payload(name) }, response);
    assert.equal(response.statusCode, 409, name);
    assert.equal(response.body.error, 'NAME_TAKEN');
    assert.equal(response.body.field, 'name');
  }
});

test('rule 44 — create refuses the name of another custom e-mail, accepts a free one', () => {
  const controller = controllerOf([{ ...SHIPPED, stableKey: null, name: 'Rappel perso' }]);
  const taken = res();
  controller.create({ body: payload('rappel perso') }, taken);
  assert.equal(taken.statusCode, 409);
  const free = res();
  controller.create({ body: payload('Autre rappel') }, free);
  assert.equal(free.statusCode, 201);
});

test('rule 44 — update: a custom e-mail cannot take another e-mail\'s name, may keep its own, and a shipped one is never refused', () => {
  const controller = controllerOf([SHIPPED, { ...SHIPPED, stableKey: null, name: 'Perso' }, { ...SHIPPED, stableKey: null, name: 'Perso 2' }]);
  const renamed = res();
  controller.update({ params: { id: 2 }, body: { name: NAME } }, renamed);
  assert.equal(renamed.statusCode, 409);
  const sibling = res();
  controller.update({ params: { id: 2 }, body: { name: 'perso 2' } }, sibling);
  assert.equal(sibling.statusCode, 409);
  const same = res();
  controller.update({ params: { id: 2 }, body: { name: 'Perso' } }, same);
  assert.equal(same.statusCode, 200);
  const shipped = res();
  controller.update({ params: { id: 1 }, body: { name: 'Perso' } }, shipped);
  assert.equal(shipped.statusCode, 200, 'a shipped e-mail prints its own name, whatever is stored');
});

test('rule 44 — the apostrophe and the non-breaking space do not make a name different (loop 2 r4, emails-e4)', () => {
  const controller = controllerOf([{ ...SHIPPED, stableKey: null, name: 'Avis d’annulation de l’hôte' }]);
  for (const name of ["Avis d'annulation de l'hôte", 'Avis d‘annulation de l‘hôte', 'Avis d’annulation  de l’hôte']) {
    const response = res();
    controller.create({ body: payload(name) }, response);
    assert.equal(response.statusCode, 409, name);
    assert.equal(response.body.error, 'NAME_TAKEN');
  }
});
