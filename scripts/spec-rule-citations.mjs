/**
 * The reading of « rule N » citations in test files — shared by `check-spec-coverage.mjs` (the gate)
 * and `test-audit/redundancy.mjs` (specs/tech/test-redundancy-audit.md rule 3: one parser, no second regex).
 */

// Un numéro de règle : 10, 2bis, 11quater, 20c. Gardé en chaîne, minuscule — c'est un identifiant, pas un
// nombre : « 2 » et « 2bis » sont deux règles distinctes.
export const RULE_ID = String.raw`\d+(?:bis|ter|quater|[a-z])?`;

// ── Lecture des citations dans les tests ─────────────────────────────────────

// `specs/<domain>/<name>.md` : le dossier range, le nom identifie (une spec = un nom unique dans `specs/`).
export const SPEC_MENTION = /specs\/(?:[a-z0-9-]+\/)*([a-z0-9-]+)\.md/gi;
// « rule 10 », « rules 4-5 », « règle 11bis », « rules 28 + 30b ».
const CITATION = new RegExp(
  String.raw`(?:rules?|règles?)\s+(${RULE_ID}(?:\s*(?:[-–+,]|et|and)\s*${RULE_ID})*)`,
  'gi',
);

// « 4-5 » désigne les règles 4 ET 5 ; « 28 + 30b » en désigne deux. Une plage entre deux identifiants
// suffixés (« 2bis-4 ») n'a pas de sens : on ne garde alors que les bornes. `maxSpan` écarte les faux intervalles de la prose.
export function expandGroup(group, maxSpan = 50) {
  const out = [];
  const parts = String(group).split(/\s*(?:[+,]|et|and)\s*/i).filter(Boolean);
  for (const part of parts) {
    const range = part.match(new RegExp(String.raw`^(${RULE_ID})\s*[-–]\s*(${RULE_ID})$`, 'i'));
    if (range) {
      const a = Number.parseInt(range[1], 10);
      const b = Number.parseInt(range[2], 10);
      const plain = /^\d+$/.test(range[1]) && /^\d+$/.test(range[2]);
      if (plain && Number.isFinite(a) && Number.isFinite(b) && b >= a && b - a <= maxSpan) {
        for (let n = a; n <= b; n += 1) out.push(String(n));
        continue;
      }
      out.push(range[1].toLowerCase(), range[2].toLowerCase());
      continue;
    }
    out.push(part.toLowerCase());
  }
  return out;
}

// Une date (« 2026-08-31 ») ressemble à une plage de règles. Et aucune spec n'a 200 règles : au-delà,
// c'est un numéro de version, une année ou un montant. Les deux filtres évitent des couvertures
// fantômes, qui seraient pires que pas de couverture du tout.
const PLAUSIBLE_RULE = /^\d{1,3}(?:bis|ter|quater|[a-z])?$/i;
const isPlausible = (id) => PLAUSIBLE_RULE.test(id) && Number.parseInt(id, 10) <= 200;

// Une citation est rattachée à la spec nommée juste au-dessus d'elle — mais « juste » veut dire dans
// le même commentaire, pas n'importe où avant. Sans cette borne, un fichier qui mentionne une spec
// secondaire en passant (« colonnes ajoutées par une migration, cf. specs/tech/migrations-baseline.md »)
// voyait toutes ses citations suivantes lui être attribuées, ce qui produisait à la fois une fausse
// couverture là-bas et des citations orphelines ici. Au-delà, on retombe sur la spec que le fichier
// annonce en tête — la convention veut qu'un fichier de test ouvre en nommant son sujet.
const NEAR_LINES = 3;

// « reservation-refunds.md rule 38 », « public-online-payment rule 12 » : la spec est nommée juste avant
// « rule », sans le préfixe `specs/`. Reconnue seulement si ce nom est celui d'une spec existante.
const NAME_BEFORE_CITATION = /([a-z0-9]+(?:-[a-z0-9]+)+)(?:\.md)?\s*(?:§\s*[\d.]+\s*)?,?\s*$/i;

/**
 * Les couples (spec, règle) cités par un fichier de test (règle 3).
 *
 * `knownSpecs` (ensemble de noms de specs) active la forme « <spec> rule N » sans préfixe `specs/`.
 *
 * @returns {Array<{spec: string, rule: string}>}
 */
export function parseCitations(source, knownSpecs = null) {
  const text = String(source || '');
  const lineOf = (index) => text.slice(0, index).split('\n').length;
  const specs = [...text.matchAll(SPEC_MENTION)]
    .map((m) => ({ at: m.index, line: lineOf(m.index), name: m[1].toLowerCase() }));
  if (specs.length === 0 && !knownSpecs) return [];
  const primary = specs.length ? specs[0].name : null;
  const out = [];
  for (const m of text.matchAll(CITATION)) {
    const line = lineOf(m.index);
    let near = null;
    for (const s of specs) {
      if (s.at > m.index) break;
      if (line - s.line <= NEAR_LINES) near = s;
    }
    const lineStart = text.lastIndexOf('\n', m.index - 1) + 1;
    const named = knownSpecs && text.slice(lineStart, m.index).match(NAME_BEFORE_CITATION);
    const spec = named && knownSpecs.has(named[1].toLowerCase()) ? named[1].toLowerCase() : (near ? near.name : primary);
    if (!spec) continue;
    for (const rule of expandGroup(m[1])) {
      if (isPlausible(rule)) out.push({ spec, rule });
    }
  }
  return out;
}
