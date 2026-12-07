/**
 * Mon bain — the bath spaces (specs/guest-app/guest-app-bath-session-access.md rules 9, 11, 12, 20): one card per hourly resource sold outside a stay. In the app or not, the modules the
 * guest of a session sees (« Ma séance » always on), the home photo, the two website addresses of the ended screen, and the booklet of the space — existing pages of the library,
 * placed here, ordered and published like a lodging's. Saved per space with its own button.
 */
import { useEffect, useState } from 'react';
import {
  Box, Button, IconButton, Switch, TextField, Tooltip, Typography,
} from '@mui/material';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import PageActionBar from '@guestflow/components/PageActionBar';
import ErrorAlert from '@guestflow/components/ErrorAlert';
import LoadingState from '@guestflow/components/LoadingState';
import EmptyState from '@guestflow/components/EmptyState';
import StudioPage from '../components/StudioPage';
import Section from '../components/Section';
import MediaPicker from '../components/MediaPicker';
import { useLoad } from '../hooks/useLoad';
import { useDirtyGuard } from '../hooks/useDirtyGuard';
import { api } from '../services/api';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const formOf = (space) => ({
  enabled: space.enabled,
  modules: space.modules.map(({ key, on }) => ({ key, on })),
  heroMediaId: space.heroMediaId || null,
  giftUrl: space.giftUrl || '',
  bookUrl: space.bookUrl || '',
});
const URL_HELP = 'Une adresse commençant par https://. Vide : l’action n’est pas proposée.';

function ModuleRow({ module, label, first, last, onToggle, onMove }) {
  const locked = module.key === 'session';
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 0.5, borderBottom: 1, borderColor: 'divider' }}>
      <Typography sx={{ flex: 1, fontWeight: 600 }}>{label}</Typography>
      <Tooltip title="Monter"><span><IconButton aria-label={`Monter ${label}`} disabled={first} onClick={() => onMove(-1)} sx={{ width: 44, height: 44 }}><ArrowUpwardIcon fontSize="small" /></IconButton></span></Tooltip>
      <Tooltip title="Descendre"><span><IconButton aria-label={`Descendre ${label}`} disabled={last} onClick={() => onMove(1)} sx={{ width: 44, height: 44 }}><ArrowDownwardIcon fontSize="small" /></IconButton></span></Tooltip>
      <Switch checked={module.on} disabled={locked} onChange={(e) => onToggle(e.target.checked)} slotProps={{ input: { 'aria-label': locked ? `${label}, toujours affichée` : label } }} />
    </Box>
  );
}

function BookletSection({ space, lodgings, onChanged }) {
  const data = useLoad(() => api.bathBooklet(space.resourceId), [space.resourceId]);
  const library = useLoad(() => Promise.all(lodgings.map((l) => api.booklet(l.propertyId))).then((all) => {
    const byId = new Map();
    all.forEach((b) => b.pages.forEach((p) => { if (!byId.has(p.id)) byId.set(p.id, p); }));
    return [...byId.values()].sort((a, b) => a.title.localeCompare(b.title, 'fr'));
  }), [lodgings.length]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const pages = data.data ? data.data.pages : [];
  const placed = new Set(pages.map((p) => p.id));
  const offered = (library.data || []).filter((p) => !placed.has(p.id));
  const run = async (work) => {
    setBusy(true);
    setError(null);
    try { await work(); data.reload(); onChanged(); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  const save = (list) => run(() => api.saveBathBooklet(space.resourceId, list.map((p, sortOrder) => ({ pageId: p.id, sortOrder, published: p.published }))));
  const move = (index, step) => { const next = pages.slice(); const [item] = next.splice(index, 1); next.splice(index + step, 0, item); save(next); };
  return (
    <Section id={`livret-${space.resourceId}`} title="Infos pratiques" description="Les pages du livret que voient les clients de ce bain : comment venir, stationnement, vestiaire et douche, règles du bain, contacts. Ce sont les pages de la bibliothèque du livret, partagées avec les logements.">
      {error ? <ErrorAlert message={error} /> : null}
      {data.error ? <ErrorAlert message={data.error.message} onRetry={data.reload} /> : null}
      {!data.data && !data.error ? <LoadingState /> : null}
      {data.data && !pages.length ? <Typography variant="body2" sx={{ color: 'text.secondary' }}>Aucune page pour l’instant : le module « Infos pratiques » n’apparaît pas.</Typography> : null}
      {pages.map((page, index) => (
        <Box key={page.id} sx={{ display: 'flex', alignItems: 'center', gap: 1, borderBottom: 1, borderColor: 'divider', py: 0.5 }}>
          <Typography sx={{ flex: 1, minWidth: 0 }} noWrap>{page.title}</Typography>
          <IconButton aria-label={`Monter ${page.title}`} disabled={busy || index === 0} onClick={() => move(index, -1)} sx={{ width: 44, height: 44 }}><ArrowUpwardIcon fontSize="small" /></IconButton>
          <IconButton aria-label={`Descendre ${page.title}`} disabled={busy || index === pages.length - 1} onClick={() => move(index, 1)} sx={{ width: 44, height: 44 }}><ArrowDownwardIcon fontSize="small" /></IconButton>
          <Switch checked={page.published} disabled={busy} onChange={(e) => save(pages.map((p) => (p.id === page.id ? { ...p, published: e.target.checked } : p)))} slotProps={{ input: { 'aria-label': `Afficher ${page.title}` } }} />
          <Button color="inherit" disabled={busy} onClick={() => run(() => api.unshareBathPage(page.id, space.resourceId))} sx={{ minHeight: 44 }}>Retirer</Button>
        </Box>
      ))}
      {offered.length ? (
        <TextField select SelectProps={{ native: true }} label="Ajouter une page existante" value="" disabled={busy} onChange={(e) => e.target.value && run(() => api.shareBathPage(Number(e.target.value), space.resourceId))} InputLabelProps={{ shrink: true }}>
          <option value="">Choisir une page…</option>
          {offered.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
        </TextField>
      ) : null}
      {data.data ? (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
          <Button variant="outlined" disabled={busy || (data.data.upToDate && Boolean(data.data.version))} onClick={() => run(() => api.publishBath(space.resourceId))} sx={{ minHeight: 44 }}>Publier</Button>
          <Typography variant="body2" sx={{ color: 'text.secondary' }}>{data.data.version ? (data.data.upToDate ? 'Publié : les clients voient ces pages.' : 'Des changements ne sont pas encore publiés.') : 'Jamais publié : rien n’est visible des clients.'}</Typography>
        </Box>
      ) : null}
    </Section>
  );
}

function SpaceCard({ space, media, lodgings, onSaved }) {
  const saved = formOf(space);
  const [form, setForm] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => { setForm(formOf(space)); }, [space]);
  const dirty = !same(form, saved);
  useDirtyGuard(dirty);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await api.saveBathSpace(space.resourceId, { ...form, modules: form.modules.map((m, order) => ({ ...m, order })) });
      onSaved(out.space);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const labelOf = (key) => space.modules.find((m) => m.key === key).label;
  const toggle = (key, on) => setForm((f) => ({ ...f, modules: f.modules.map((m) => (m.key === key ? { ...m, on } : m)) }));
  const move = (index, step) => setForm((f) => {
    const next = f.modules.slice();
    const [item] = next.splice(index, 1);
    next.splice(index + step, 0, item);
    return { ...f, modules: next };
  });
  return (
    <>
      <Section
        id={`bain-${space.resourceId}`}
        title={space.name}
        description="Les clients qui réservent ce bain sans séjour reçoivent, dans leur confirmation, le lien de leur application « Mon bain »."
        action={<Switch checked={form.enabled} onChange={(e) => setForm((f) => ({ ...f, enabled: e.target.checked }))} slotProps={{ input: { 'aria-label': `${space.name} dans l’application` } }} />}
      >
        {error ? <ErrorAlert message={error} /> : null}
        {form.enabled ? null : <Typography variant="body2" sx={{ color: 'text.secondary' }}>Coupé : pas de lien, pas de clé de portail ajoutée, rien dans les e-mails.</Typography>}
        <Box>
          {form.modules.map((m, index) => (
            <ModuleRow key={m.key} module={m} label={labelOf(m.key)} first={index === 0} last={index === form.modules.length - 1} onToggle={(on) => toggle(m.key, on)} onMove={(step) => move(index, step)} />
          ))}
        </Box>
        <MediaPicker label="Photo de l’accueil" ratio="3:2" mediaId={form.heroMediaId} media={media} onChange={(id) => setForm((f) => ({ ...f, heroMediaId: id }))} />
        <TextField label="Adresse des bons cadeaux" value={form.giftUrl} onChange={(e) => setForm((f) => ({ ...f, giftUrl: e.target.value }))} helperText={`« Offrir un bon cadeau », sur l’écran de fin. ${URL_HELP}`} fullWidth />
        <TextField label="Adresse de la réservation du bain" value={form.bookUrl} onChange={(e) => setForm((f) => ({ ...f, bookUrl: e.target.value }))} helperText={`« Réserver une autre séance », sur l’écran de fin. ${URL_HELP}`} fullWidth />
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          <Button variant="contained" disabled={!dirty || busy} onClick={save} sx={{ minHeight: 44 }}>Enregistrer</Button>
          <Button color="inherit" disabled={!dirty || busy} onClick={() => setForm(saved)} sx={{ minHeight: 44 }}>Annuler</Button>
        </Box>
      </Section>
      {space.enabled ? <BookletSection space={space} lodgings={lodgings} onChanged={() => {}} /> : null}
    </>
  );
}

export default function BathSpacesPage({ lodgings }) {
  const data = useLoad(() => Promise.all([api.bathSpaces(), api.media()]).then(([spaces, media]) => ({ spaces: spaces.spaces, media })), []);
  const bar = <PageActionBar title="Mon bain" />;
  if (!data.data) return <StudioPage bar={bar}>{data.error ? <ErrorAlert message={data.error.message} onRetry={data.reload} /> : <LoadingState />}</StudioPage>;
  const { spaces, media } = data.data;
  const replace = (space) => data.setData((d) => ({ ...d, spaces: d.spaces.map((s) => (s.resourceId === space.resourceId ? space : s)) }));
  return (
    <StudioPage bar={bar}>
      {spaces.length ? spaces.map((space) => (
        <SpaceCard key={space.resourceId} space={space} media={media} lodgings={lodgings} onSaved={replace} />
      )) : <EmptyState title="Aucun bain vendu hors séjour" message="Une ressource à l’heure vendue hors séjour apparaît ici pour avoir son application « Mon bain »." />}
    </StudioPage>
  );
}
