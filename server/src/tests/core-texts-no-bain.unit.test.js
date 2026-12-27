// specs/resources/outside-booking-fiche-page.md rule 47 (loop dec3 genericity-5) — the core's texts say « séance », never « bain » (the brand « Mon bain » of the guest app stays).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..', '..');
const CORE_FILES = [
  'server/src/studio/lodgingSubject.js',
  'server/src/domains/devis/models/devisModel.js',
  'server/src/domains/devis/models/devisConversionModel.js',
  'server/src/domains/reservations/utils/arrivalTimeChange.js',
  'server/src/domains/reservations/utils/sessionMoveLock.js',
  'server/src/domains/emails/utils/emailTimeline.js',
  'server/src/domains/emails/utils/templateTokens.js',
  'server/src/domains/emails/utils/outsideMailSamples.js',
  'client/src/constants/closuresSections.js',
  'client/src/constants/optionsResourcesTexts.js',
  'client/src/components/AbsenceFields.jsx',
  'client/src/components/reservation/OptionRow.jsx',
  'client/src/pages/reservation/useFicheSave.js',
];
// What is not the hourly resource: the guest app's brand and its template name, the bath mat and towel articles, the swimsuit, the channel identifier.
const ALLOWED = /Mon bain|mon-bain|Tapis de bain|tapis de bain|maillot de bain|Serviette de bain|serviette de bain/g;
const withoutComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((line) => !/^\s*\/\//.test(line)).join('\n');

test('rule 47 — no core text names the hourly resource « bain » / « nordic bath »', () => {
  CORE_FILES.forEach((file) => {
    const text = withoutComments(fs.readFileSync(path.join(ROOT, file), 'utf8')).replace(ALLOWED, '');
    const hits = text.split('\n').filter((line) => /\bbains?\b|nordique|nordic/i.test(line.replace(/nordicBath\w*|hasNordicBath/g, '')));
    assert.deepEqual(hits, [], file);
  });
});

test('rule 47 — the heating-lock message and the sample resource are neutral', () => {
  assert.match(require('../domains/reservations/utils/sessionMoveLock').MESSAGE, /^La séance est déjà en chauffe/);
  const { sampleFor } = require('../domains/emails/utils/outsideMailSamples');
  if (typeof sampleFor === 'function') assert.doesNotMatch(JSON.stringify(sampleFor('session_booking_confirmation', 'fr')), /bain/i);
});
