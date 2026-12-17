// specs/gift-vouchers/gift-voucher-campaigns.md rule 10 — a recipe is capped at 10 MB (the largest real one is 2.6 MB): the archive, and the total the entries declare, which fflate allocates up front.
const test = require('node:test');
const assert = require('node:assert/strict');
const { zipSync, strToU8 } = require('fflate');

const { createRecipe, MAX_RECIPE_BYTES, TOO_HEAVY } = require('../recipe');

const { importArchive } = createRecipe({});
const MB = 1024 * 1024;
const zip = (entries) => Buffer.from(zipSync(entries, { level: 9 }));
const refusal = async (buffer) => (await importArchive(buffer)).errors[0].message;

test('entries declaring more than the cap in total are refused before any is extracted', async () => {
  const chunk = new Uint8Array(6 * MB);
  const buffer = zip({ 'campaign.json': strToU8('{}'), 'images/a.png': chunk, 'images/b.png': chunk });
  assert.ok(buffer.length < MAX_RECIPE_BYTES, 'a tiny archive that declares a lot');
  assert.equal(await refusal(buffer), TOO_HEAVY);
  assert.equal(TOO_HEAVY, 'Archive trop lourde : 10 Mo au plus.');
});

test('an archive file over the cap is refused', async () => {
  assert.equal(await refusal(Buffer.alloc(MAX_RECIPE_BYTES + 1)), TOO_HEAVY);
});

test('entries that are not the recipe\'s own are never extracted, whatever they declare', async () => {
  const buffer = zip({ 'campaign.json': strToU8('not json'), 'decoy.bin': new Uint8Array(60 * MB) });
  assert.equal(await refusal(buffer), 'campaign.json n’est pas un JSON valide.');
});
