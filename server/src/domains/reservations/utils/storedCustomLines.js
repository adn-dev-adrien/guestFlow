/**
 * specs/reservations/reservation-save-keeps-pricing.md rule 19 — which stored row a posted custom line is. A custom line's id
 * rolls at every priced save, so a form loaded earlier may carry none or a stale one: by id first, over every line so
 * a new line sharing the text never takes a row another line names, then by normalised text. Each row answers once.
 * A line its caller appends (`newLine`: the fiche's typed line, a sale's line) is no stored row whatever its text
 * (pricing-components rule 94 reading, loop t16 S16-3 b): a line removed and typed again under the same label in one
 * save is a new line, never the removed row with its number, discount and money.
 */
const { extraLineKey } = require('../../pricing/utils/midStayExtras');
const { isPricedCustomLine } = require('../../pricing/utils/pricing/storedLines');

const textKey = (description) => extraLineKey({ isCustom: true, title: description });

function matchStoredCustomLines(postedLines, storedRows) {
  const free = [...storedRows];
  const take = (at) => (at >= 0 ? free.splice(at, 1)[0] : null);
  // A line the engine does not price (blank, 0 €) is no line: it names no row, so the row it carried is removed for every judge (loop t17 O-V17-1).
  const priced = postedLines.map((line) => isPricedCustomLine(line));
  const matches = postedLines.map((line, index) => (
    priced[index] && line?.customOptionId != null ? take(free.findIndex((row) => row.id === Number(line.customOptionId))) : null
  ));
  return postedLines.map((line, index) => {
    if (matches[index]) return matches[index];
    if (!priced[index] || line?.newLine) return null;
    const key = textKey(line?.description);
    return key ? take(free.findIndex((row) => textKey(row.description) === key)) : null;
  });
}

/**
 * specs/pricing/pricing-components.md rule 79 reading (loop t13 S13-1) — the engine reads a stored line's facts (its discount, moment, sale date)
 * under its text key, while a renamed line keeps its row. `renames` are `[{ id, from, to }]` (the posted lines whose text alone changed),
 * `lineIdOf` maps a stored row id to its `lineId`: each renamed line's fact moves to its new key — the old key is freed first, so a new line
 * posted under the old text, a swap of two labels, or a line renamed onto the text of a line this save removes reads only its own fact.
 * A fact that is not this row's (two rows of one text, the first holds the key) stays where it is.
 */
function renamedCustomLineFacts(facts, renames, lineIdOf) {
  const moves = (renames || [])
    .map(({ id, from, to }) => ({ from: textKey(from), to: textKey(to), lineId: lineIdOf.get(Number(id)) }))
    .filter((move) => move.from && move.to && move.from !== move.to && move.lineId != null
      && facts[move.from] && facts[move.from].table === 'custom' && Number(facts[move.from].lineId) === Number(move.lineId))
    .map((move) => ({ ...move, fact: facts[move.from] }));
  if (moves.length === 0) return facts;
  const out = { ...facts };
  for (const move of moves) delete out[move.from];
  for (const move of moves) out[move.to] = move.fact;
  return out;
}

/**
 * Pricing-components rule 94 reading (loop t16 S16-3 b) — the engine reads a free line's facts (discount, moment, sale date) under its text key.
 * A stored row the save removes leaves its fact behind under that key: a NEW posted line of the same text (no stored row answers it) would read
 * it and take the removed line's discount. The fact of a removed row is dropped when a new line takes its key; a removed row whose key no line
 * takes keeps its fact (the readers of a removed line — its payment, its refusal — still find it). `storedRows`: `[{ id, description, lineId }]`.
 */
function withoutRemovedLineFacts(facts, postedLines, storedRows) {
  const posted = Array.isArray(postedLines) ? postedLines : [];
  const rows = Array.isArray(storedRows) ? storedRows : [];
  if (posted.length === 0 || rows.length === 0) return facts;
  const matches = matchStoredCustomLines(posted, rows);
  const named = new Set(matches.filter(Boolean).map((row) => Number(row.id)));
  const removedLineIds = new Set(rows.filter((row) => !named.has(Number(row.id)) && row.lineId != null).map((row) => Number(row.lineId)));
  const freed = posted.filter((line, index) => !matches[index]).map((line) => textKey(line?.description))
    .filter((key) => key && facts[key] && facts[key].table === 'custom' && removedLineIds.has(Number(facts[key].lineId)));
  if (freed.length === 0) return facts;
  const out = { ...facts };
  for (const key of freed) delete out[key];
  return out;
}

/**
 * Pricing-components rule 79 reading (loop t17 D17-1) — the writer takes the row the save's judges chose, never a text comparison of its own:
 * `matchStoredCustomLines` runs once over the POSTED lines (the list every judge reads), and each priced custom line the writer receives names
 * its posted line's row by `customOptionId`; a line no row answers is `newLine` (it takes nothing). The engine keeps the posted lines it prices
 * in order (`isPricedCustomLine`), which pairs the two lists. `pricedLines` is the quote's `optionLines` (catalogue lines pass unchanged).
 */
function pricedCustomLinesNamingRows(postedLines, pricedLines, storedRows) {
  const posted = Array.isArray(postedLines) ? postedLines : [];
  const matches = matchStoredCustomLines(posted, Array.isArray(storedRows) ? storedRows : []);
  const rowOfPriced = posted.map((line, index) => (isPricedCustomLine(line) ? matches[index] : undefined)).filter((row) => row !== undefined);
  let at = 0;
  return (pricedLines || []).map((line) => {
    if (!line || !line.isCustom) return line;
    const row = rowOfPriced[at];
    at += 1;
    const { customOptionId, newLine, ...rest } = line;
    return row ? { ...rest, customOptionId: Number(row.id) } : { ...rest, newLine: true };
  });
}

module.exports = { matchStoredCustomLines, renamedCustomLineFacts, withoutRemovedLineFacts, pricedCustomLinesNamingRows };
