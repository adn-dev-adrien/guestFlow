/**
 * The self-contained HTML report of the test redundancy audit — specs/tech/test-redundancy-audit.md rule 8.
 * No font, script or image is fetched: system fonts, inline SVG charts, one inline script for the filters.
 * The text is French (it is read by the operator), the identifiers stay as they are in the code.
 */

const COLORS = { redundant: '#c2410c', kept: '#cbd5e1', delete: '#b91c1c', merge: '#b45309', keep: '#15803d', todo: '#94a3b8', exact: '#b91c1c', shape: '#b45309', 'title-rule': '#475569' };
const SUITE_LABELS = { server: 'Serveur', client: 'Client', guest: 'Appli séjour', studio: 'Studio', 'control-plane': 'Control-plane' };
const VERDICT_LABELS = { delete: 'supprimer', merge: 'fusionner', keep: 'garder', todo: 'à classer' };
const KIND_LABELS = { exact: 'identique', shape: 'même forme, valeurs différentes', 'title-rule': 'même titre et même règle' };

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const nf = (n) => new Intl.NumberFormat('fr-FR').format(Math.round(n));
const minutes = (ms) => { const m = ms / 60000; return `${m >= 10 ? nf(m) : new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(m)} min`; };

/** One horizontal stacked bar per row, labelled directly (no legend to decode). */
function stackedBars(rows, { title, format = nf, max }) {
  const top = max ?? Math.max(1, ...rows.map((r) => r.segments.reduce((a, s) => a + s.v, 0)));
  const rowH = 34; const labelW = 120; const valueW = 130; const W = 640; const barW = W - labelW - valueW;
  const h = rows.length * rowH + 6;
  const body = rows.map((r, i) => {
    let x = labelW;
    const y = i * rowH + 4;
    const total = r.segments.reduce((a, s) => a + s.v, 0);
    const bars = r.segments.map((s) => {
      const w = (s.v / top) * barW;
      const rect = w > 0 ? `<rect x="${x.toFixed(1)}" y="${y}" width="${Math.max(w, s.v > 0 ? 1.5 : 0).toFixed(1)}" height="22" rx="3" fill="${s.color}"><title>${esc(s.name)} : ${format(s.v)}</title></rect>` : '';
      x += w;
      return rect;
    }).join('');
    return `<text x="${labelW - 8}" y="${y + 15}" text-anchor="end" class="lbl">${esc(r.label)}</text>${bars}<text x="${(x + 8).toFixed(1)}" y="${y + 15}" class="val">${esc(r.note ?? format(total))}</text>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${h}" role="img" aria-label="${esc(title)}" class="chart">${body}</svg>`;
}

const legend = (items) => `<p class="legend">${items.map((i) => `<span><i style="background:${i.color}"></i>${esc(i.name)}</span>`).join('')}</p>`;

function section(title, lead, inner) {
  return `<section><h2>${esc(title)}</h2>${lead ? `<p class="lead">${lead}</p>` : ''}${inner}</section>`;
}

/** @param {object} data  the `candidates.json` document */
export function buildReport(data) {
  const suites = Object.entries(data.suites);
  const label = (s) => SUITE_LABELS[s] || s;
  const red = { color: COLORS.redundant, name: 'redondant' };
  const kept = { color: COLORS.kept, name: 'conservé' };
  const pair = (total, part, extra = {}) => [{ ...red, v: part, ...extra }, { ...kept, v: Math.max(0, total - part) }];
  const pairLegend = legend([{ color: COLORS.redundant, name: 'redondant' }, { color: COLORS.kept, name: 'conservé' }]);

  const tile = (big, small) => `<div class="tile"><b>${big}</b><span>${small}</span></div>`;
  const g = data.gain;
  const banner = data.sample
    ? `<aside class="warn"><b>Échantillon.</b> ${data.sample} fichiers par suite : les chiffres ci-dessous décrivent l'échantillon, pas le dépôt. Un fichier n'y est redondant que par rapport aux autres fichiers de l'échantillon. Le rapport complet sera régénéré par <code>node scripts/test-audit/run.mjs</code>.</aside>`
    : '';

  const testsChart = stackedBars(suites.map(([s, v]) => ({ label: label(s), segments: pair(v.tests, v.redundantTests), note: `${nf(v.redundantTests)} sur ${nf(v.tests)}` })), { title: 'Tests redondants par suite' });
  const filesChart = stackedBars(suites.map(([s, v]) => ({ label: label(s), segments: pair(v.files, v.redundantFiles), note: `${nf(v.redundantFiles)} sur ${nf(v.files)}` })), { title: 'Fichiers redondants par suite' });
  const timeChart = stackedBars(suites.map(([s, v]) => ({ label: label(s), segments: pair(v.ms, v.redundantMs), note: `${minutes(v.redundantMs)} sur ${minutes(v.ms)}` })), { title: 'Temps cumulé des fichiers redondants par suite', format: minutes });

  const fam = data.families.slice(0, 12);
  const famChart = fam.length
    ? stackedBars(fam.map((f) => ({ label: f.family.length > 18 ? `${f.family.slice(0, 17)}…` : f.family, segments: pair(f.tests, f.redundantTests), note: `${nf(f.redundantTests)} sur ${nf(f.tests)}` })), { title: 'Familles qui portent le plus de redondance' })
    : '<p class="empty">Aucun fichier redondant dans cette mesure.</p>';

  const cls = data.classification;
  const clsChart = stackedBars([{
    label: 'Fichiers',
    segments: ['delete', 'merge', 'keep', 'todo'].map((k) => ({ v: cls[k], color: COLORS[k], name: VERDICT_LABELS[k] })),
    note: `${nf(cls.delete)} / ${nf(cls.merge)} / ${nf(cls.keep)} / ${nf(cls.todo)}`,
  }], { title: 'Répartition supprimer, fusionner, garder' });
  const clsLegend = legend(['delete', 'merge', 'keep', 'todo'].map((k) => ({ color: COLORS[k], name: VERDICT_LABELS[k] })));

  const dupChart = stackedBars(suites.map(([s, v]) => ({
    label: label(s),
    segments: ['exact', 'shape', 'title-rule'].map((k) => ({ v: v.duplicateGroups[k] || 0, color: COLORS[k], name: KIND_LABELS[k] })),
    note: `${nf(Object.values(v.duplicateGroups).reduce((a, b) => a + b, 0))} groupes`,
  })), { title: 'Tests en double par suite' });
  const dupLegend = legend(['exact', 'shape', 'title-rule'].map((k) => ({ color: COLORS[k], name: KIND_LABELS[k] })));

  const unmeasuredRows = suites.filter(([, v]) => v.unmeasured > 0).map(([s, v]) => `<li>${esc(label(s))} : ${nf(v.unmeasured)} fichier(s) hors mesure (échec, aucun code de production couvert, aucun dump)</li>`).join('');

  const payload = JSON.stringify({ items: data.items, suites: suites.map(([s]) => [s, label(s)]), verdicts: VERDICT_LABELS, kinds: KIND_LABELS }).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Audit de redondance des tests</title>
<style>
:root{color-scheme:light dark;--bg:#fafaf9;--fg:#1c1917;--mut:#57534e;--line:#e7e5e4;--card:#fff;--acc:${COLORS.redundant}}
@media (prefers-color-scheme:dark){:root{--bg:#1c1917;--fg:#fafaf9;--mut:#a8a29e;--line:#44403c;--card:#292524}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
main{max-width:860px;margin:0 auto;padding:20px 16px 64px}
h1{font-size:1.6rem;margin:.2em 0}h2{font-size:1.2rem;margin:0 0 .3em}section{margin:2rem 0;padding-top:1.2rem;border-top:1px solid var(--line)}
.lead,.sub{color:var(--mut);margin:.2em 0 .8em}code{font:.9em ui-monospace,SFMono-Regular,Menlo,monospace}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:1rem 0}
.tile{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px}.tile b{display:block;font-size:1.5rem;font-variant-numeric:tabular-nums}.tile span{color:var(--mut);font-size:.85rem}
.chart{width:100%;height:auto;display:block}.chart .lbl{font-size:12px;fill:var(--fg)}.chart .val{font-size:12px;fill:var(--mut);font-variant-numeric:tabular-nums}
.legend{display:flex;flex-wrap:wrap;gap:4px 14px;margin:.2em 0 .6em;font-size:.85rem;color:var(--mut)}.legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:5px}
.warn{background:#fef3c7;color:#451a03;border-radius:10px;padding:10px 14px;margin:1rem 0}
.filters{display:flex;flex-wrap:wrap;gap:8px;margin:.6rem 0}.filters select,.filters input{font:inherit;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--fg);min-height:44px;max-width:100%}
.item{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin:8px 0}.item h3{font-size:.95rem;margin:0 0 .2em;word-break:break-all;font-weight:600}
.item p{margin:.15em 0;color:var(--mut);font-size:.88rem;word-break:break-word}.tag{display:inline-block;font-size:.75rem;padding:1px 8px;border-radius:99px;border:1px solid var(--line);margin-right:6px;color:var(--fg)}
.empty{color:var(--mut)}button{font:inherit;min-height:44px;padding:0 16px;border-radius:8px;border:1px solid var(--line);background:var(--card);color:var(--fg)}
details summary{cursor:pointer;color:var(--mut);font-size:.85rem}
</style></head><body><main>
<h1>Audit de redondance des tests</h1>
<p class="sub">Mesure faite avant toute suppression. Spec : <code>specs/tech/test-redundancy-audit.md</code>. Rien n'est supprimé par cette phase.</p>
${banner}
<div class="tiles">
${tile(nf(g.tests), 'tests redondants')}${tile(nf(g.files), 'fichiers redondants')}${tile(`≈ ${minutes(g.verifyMs)}`, `de <code>verify</code> en moins (borne haute)`)}${tile(nf(data.duplicateTotal), 'groupes de tests en double')}
</div>
<p class="lead">Un fichier est redondant quand chaque ligne et chaque branche qu'il couvre est aussi couverte par un autre fichier conservé, et que chaque règle de spec qu'il cite l'est encore ailleurs. Couverture égale ne veut pas dire assertions égales : chaque candidat est relu avant d'être touché (supprimer, fusionner ou garder).</p>

${section('Tests par suite', 'Part des tests qui vivent dans un fichier redondant.', pairLegend + testsChart)}
${section('Fichiers par suite', '', pairLegend + filesChart)}
${section('Coût en temps', `Temps cumulé mesuré des fichiers (durée du processus de chaque fichier). Le gain sur <code>verify</code> est la part de ce temps rapportée aux ${g.verifyBaseMin} minutes de verify citées par la spec : une borne haute, verify contient aussi les builds et l'E2E.`, pairLegend + timeChart)}
${section('Familles les plus redondantes', 'Dossier de plugin, dossier du client, ou domaine de la spec citée en premier pour le serveur.', pairLegend + famChart)}
${section('Supprimer, fusionner, garder', `Classement par relecture (un agent neuf par candidat, avec le fichier et les fichiers conservés qui le couvrent). Vide tant que <code>classification.json</code> est absent : tout est « à classer ».`, clsLegend + clsChart)}
${section('Tests en double', `Dans un même paquet : corps identique, corps de même forme aux valeurs près (candidats à un test à tableau), ou même titre citant la même règle. Les corps de moins de ${data.minBodyNodes} nœuds ne sont pas comptés.`, dupLegend + dupChart)}

<section id="candidates"><h2>Candidats</h2>
<p class="lead">Fichiers redondants et groupes de tests en double, avec la raison.${unmeasuredRows ? '' : ''}</p>
<div class="filters">
<select id="f-suite" aria-label="Suite"><option value="">Toutes les suites</option></select>
<select id="f-family" aria-label="Famille"><option value="">Toutes les familles</option></select>
<select id="f-type" aria-label="Type"><option value="">Tous les types</option><option value="file">Fichiers redondants</option><option value="dup">Tests en double</option></select>
<select id="f-verdict" aria-label="Classement"><option value="">Tous les classements</option></select>
<input id="f-text" type="search" placeholder="Filtrer par nom" aria-label="Filtrer par nom">
</div>
<p class="sub" id="count"></p><div id="list"></div><p><button id="more" hidden>Afficher la suite</button></p>
${unmeasuredRows ? `<details><summary>Fichiers hors mesure</summary><ul>${unmeasuredRows}</ul></details>` : ''}
</section>
<p class="sub">Méthode : couverture V8 par fichier de test (lignes et branches du code de production du paquet), un processus par fichier ; ordre de décision par durée décroissante, recalcul après chaque retrait ; aucun historique d'instabilité n'est lu, l'ordre ne tient que de la durée.</p>
</main>
<script id="data" type="application/json">${payload}</script>
<script>
(function(){
var D=JSON.parse(document.getElementById('data').textContent),$=function(i){return document.getElementById(i)},PAGE=40,shown=PAGE;
function opt(sel,v,t){var o=document.createElement('option');o.value=v;o.textContent=t;sel.appendChild(o)}
D.suites.forEach(function(s){opt($('f-suite'),s[0],s[1])});
var fams={};D.items.forEach(function(i){fams[i.family]=1});Object.keys(fams).sort().forEach(function(f){opt($('f-family'),f,f)});
Object.keys(D.verdicts).forEach(function(k){opt($('f-verdict'),k,D.verdicts[k])});
function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function match(i){
 if($('f-suite').value&&i.suite!==$('f-suite').value)return false;
 if($('f-family').value&&i.family!==$('f-family').value)return false;
 if($('f-type').value&&i.type!==$('f-type').value)return false;
 if($('f-verdict').value&&(i.verdict||'todo')!==$('f-verdict').value)return false;
 var t=$('f-text').value.trim().toLowerCase();if(t&&i.name.toLowerCase().indexOf(t)<0)return false;return true}
function card(i){
 var v=i.verdict||'todo',h='<div class="item"><h3>'+esc(i.name)+'</h3><p><span class="tag">'+esc(D.suites.filter(function(s){return s[0]===i.suite})[0][1])+'</span><span class="tag">'+esc(i.family)+'</span><span class="tag">'+esc(D.verdicts[v])+'</span></p><p>'+esc(i.reason)+'</p>';
 if(i.type==='file')h+='<p>'+i.tests+' tests, '+(i.ms/1000).toFixed(1)+' s'+(i.coveredBy&&i.coveredBy.length?'. Couvert par : '+i.coveredBy.map(esc).join(', '):'')+'</p>';
 else h+='<p>'+i.members.map(function(m){return esc(m.file)+':'+m.line}).join(' · ')+'</p>';
 if(i.note)h+='<p>'+esc(i.note)+'</p>';return h+'</div>'}
function render(){var l=D.items.filter(match);$('count').textContent=l.length+' résultat(s)';$('list').innerHTML=l.slice(0,shown).map(card).join('')||'<p class="empty">Aucun résultat.</p>';$('more').hidden=l.length<=shown}
['f-suite','f-family','f-type','f-verdict','f-text'].forEach(function(id){$(id).addEventListener('input',function(){shown=PAGE;render()})});
$('more').addEventListener('click',function(){shown+=PAGE;render()});render();
})();
</script></body></html>
`;
}
