// specs/linen/bathrobe-stay-option.md rule 11bis — the J-2 confirms the booked bathrobes: one typed role, orderable with the others, its text editable (FR and EN);
// included by default, or held only for the bath sessions: no line.
const test = require('node:test');
const assert = require('node:assert/strict');

const { buildStayContent } = require('../domains/emails/utils/stayContentContext');
const { CATALOGUE, MAILS } = require('../domains/reservations/utils/stayTextCatalogue');

const ROBE = { id: 70, title: 'Peignoir', autoOptionType: 'bathrobe', displayToClient: 1 };
const BABY = { id: 71, title: 'Lit bébé', autoOptionType: 'baby_bed', displayToClient: 1 };

function booked({ lines, facts = {}, lang = 'fr' }) {
  const meta = Object.fromEntries([ROBE, BABY].map((o) => [o.id, o]));
  return buildStayContent({
    reservation: { id: 1, startDate: '2027-07-10', endDate: '2027-07-12', adults: 2, platform: 'direct' }, // date-literal-ok: nothing compares it with today
    client: { id: 1, email: 'c@x.fr' },
    property: { name: 'La Granja', nameArticle: 'à' },
    options: lines,
    facts: { optionMeta: meta, available: [ROBE, BABY], defaults: [], confirmationOrder: [], ...facts },
    lang,
  }).vars.bookedOptionsParagraph;
}

test('a booked bathrobe is confirmed with its own line, in French and in English', () => {
  assert.equal(booked({ lines: [{ optionId: 70, quantity: 2, offered: 0 }] }), 'Les peignoirs seront prêts à l’arrivée.');
  assert.equal(booked({ lines: [{ optionId: 70, quantity: 2, offered: 0 }], lang: 'en' }), 'Your bathrobes will be ready on arrival.');
});

test('the catalogue declares the text, editable on the texts page', () => {
  const entry = CATALOGUE.find((t) => t.key === 'booked.bathrobes');
  assert.deepEqual([entry.email, entry.tokens, entry.flags], [MAILS.J2, [], []]);
  assert.equal(entry.fr, 'Les peignoirs seront prêts à l’arrivée.');
  assert.equal(entry.en, 'Your bathrobes will be ready on arrival.');
});

test('a bathrobe row that only holds the bath sessions\' units is not confirmed; one with stay bathrobes beside them is', () => {
  const lines = [{ optionId: 70, quantity: 3, offered: 0 }];
  assert.equal(booked({ lines, facts: { bathrobeSessionUnits: 3 } }), '');
  assert.equal(booked({ lines, facts: { bathrobeSessionUnits: 2 } }), 'Les peignoirs seront prêts à l’arrivée.');
});

test('a bathrobe included by default is not confirmed as a booking', () => {
  assert.equal(booked({ lines: [{ optionId: 70, quantity: 2, offered: 1 }], facts: { defaults: [{ optionId: 70, offered: 1 }] } }), '');
});

test('the confirmation order places it among the others; absent from a stored order, it comes last', () => {
  const lines = [{ optionId: 70, quantity: 2, offered: 0 }, { optionId: 71, quantity: 1, offered: 0 }];
  const baby = 'Le lit bébé sera installé avant votre arrivée, avec son linge.';
  const robe = 'Les peignoirs seront prêts à l’arrivée.';
  const text = (order) => booked({ lines, facts: { confirmationOrder: order } }).split('\n');
  assert.deepEqual(text(['bathrobes', 'babyBed']).map((l) => l.slice(0, 12)), [robe.slice(0, 12), baby.slice(0, 12)]);
  assert.equal(text(['babyBed']).at(-1), robe);
  assert.equal(text([]).at(-1), robe);
});
