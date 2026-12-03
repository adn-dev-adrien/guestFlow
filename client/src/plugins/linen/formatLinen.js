/**
 * French one-line formatters for a per-type linen block `{ singleBeds, doubleBeds, babyBeds,
 * largeTowels, mediumTowels, smallTowels, bathMats, bathrobes }` (the shape every laundry endpoint emits).
 * Purely presentational — pluralisation + omission of zero segments — shared by the laundry card
 * and the extra-trip dialog so both render a block the same way.
 */

// "2 doubles · 1 simple · 3 bébé" — only non-zero segments; null when there is nothing to say.
export function formatSheets(side) {
  if (!side) return null;
  const parts = [];
  const dbl = Number(side.doubleBeds || 0);
  const sgl = Number(side.singleBeds || 0);
  const bby = Number(side.babyBeds || 0);
  if (dbl > 0) parts.push(`${dbl} double${dbl > 1 ? 's' : ''}`);
  if (sgl > 0) parts.push(`${sgl} simple${sgl > 1 ? 's' : ''}`);
  if (bby > 0) parts.push(`${bby} bébé`);
  return parts.length > 0 ? parts.join(' · ') : null;
}

// "3 grandes · 1 moyenne · 3 petites · 2 tapis · 4 peignoirs" — any size at 0 is omitted; null when all are 0.
// "tapis" is invariable (specs/linen/laundry-bath-mat.md §6); the bathrobe is the eighth type (specs/linen/bathrobe-stay-option.md rule 16).
export function formatTowels(side) {
  if (!side) return null;
  const lg = Number(side.largeTowels  || 0);
  const md = Number(side.mediumTowels || 0);
  const sm = Number(side.smallTowels  || 0);
  const bm = Number(side.bathMats     || 0);
  const br = Number(side.bathrobes    || 0);
  if (lg === 0 && md === 0 && sm === 0 && bm === 0 && br === 0) return null;
  const parts = [];
  if (lg > 0) parts.push(`${lg} grande${lg > 1 ? 's' : ''}`);
  if (md > 0) parts.push(`${md} moyenne${md > 1 ? 's' : ''}`);
  if (sm > 0) parts.push(`${sm} petite${sm > 1 ? 's' : ''}`);
  if (bm > 0) parts.push(`${bm} tapis`);
  if (br > 0) parts.push(`${br} peignoir${br > 1 ? 's' : ''}`);
  return parts.join(' · ');
}

// Both families on one line ("Draps : … · Serviettes : …"), or null when the block is empty.
export function formatLinenBlock(side) {
  const sheets = formatSheets(side);
  const towels = formatTowels(side);
  const parts = [];
  if (sheets) parts.push(`Draps : ${sheets}`);
  if (towels) parts.push(`Serviettes : ${towels}`);
  return parts.length > 0 ? parts.join(' · ') : null;
}

// "mer. 29 oct." — a date as the laundry screens name it; « dim. 25 juil. 2027 » when it is not of the current
// year (the horizon can reach into the next one). Noon avoids any timezone drift on the day.
export function formatDayShort(iso) {
  if (!iso) return '';
  const d = new Date(`${String(iso).slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return String(iso);
  const options = { weekday: 'short', day: 'numeric', month: 'short' };
  if (d.getFullYear() !== new Date().getFullYear()) options.year = 'numeric';
  return d.toLocaleDateString('fr-FR', options);
}

// "mar. 21" — the day a batch was dropped, on the pick-up side of a laundry card.
export function formatDropDay(iso) {
  if (!iso) return '';
  const d = new Date(`${String(iso).slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' });
}

// « du mer. 13 au lun. 23 nov. » — a spell of days; the month is named once when both ends share it, and a
// single day reads « le mer. 13 nov. ».
export function formatDayRange(fromIso, toIso) {
  if (!fromIso) return '';
  if (!toIso || toIso === fromIso) return `le ${formatDayShort(fromIso)}`;
  const from = new Date(`${String(fromIso).slice(0, 10)}T12:00:00`);
  const to = new Date(`${String(toIso).slice(0, 10)}T12:00:00`);
  const sameMonth = from.getFullYear() === to.getFullYear() && from.getMonth() === to.getMonth();
  const fromLabel = sameMonth
    ? from.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' })
    : formatDayShort(fromIso);
  return `du ${fromLabel} au ${formatDayShort(toIso)}`;
}
