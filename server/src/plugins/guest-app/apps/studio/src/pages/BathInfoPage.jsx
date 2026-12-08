/**
 * Infos du bain — the bath space's own facts (specs/guest-app/guest-app-studio-bath-as-lodging.md rule 3, bath spec rules 11, 12): in the app or not, the
 * home photo and the two website addresses of the ended screen. An address the server refuses (not `https://`) is shown under its field. Saved with the bar;
 * the preview shows the home with the chosen photo before « Enregistrer ».
 */
import { useEffect, useMemo, useState } from 'react';
import {
  Chip, Switch, TextField, Typography,
} from '@mui/material';
import PageActionBar from '@guestflow/components/PageActionBar';
import ErrorAlert from '@guestflow/components/ErrorAlert';
import LoadingState from '@guestflow/components/LoadingState';
import StudioPage from '../components/StudioPage';
import Section from '../components/Section';
import MediaPicker from '../components/MediaPicker';
import PhonePreview from '../components/PhonePreview';
import { useLoad } from '../hooks/useLoad';
import { useDirtyGuard } from '../hooks/useDirtyGuard';
import { usePreviewLang } from '../hooks/usePreviewLang';
import { sessionHomeView } from '../utils/previewViews';
import { api } from '../services/api';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const formOf = (space) => ({
  enabled: space.enabled,
  heroMediaId: space.heroMediaId || null,
  giftUrl: space.giftUrl || '',
  bookUrl: space.bookUrl || '',
});
const URL_HELP = 'Une adresse commençant par https://. Vide : l’action n’est pas proposée.';
const URL_FIELDS = Object.freeze(['giftUrl', 'bookUrl']);

export default function BathInfoPage({ bath, onBathChange }) {
  const id = bath.resourceId;
  const data = useLoad(() => Promise.all([api.bathSpace(id), api.settings(), api.media()]).then(([{ space }, settings, media]) => ({ space, settings, media })), [id]);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [lang, setLang] = usePreviewLang();

  const saved = data.data ? formOf(data.data.space) : null;
  useEffect(() => { if (saved) setForm(saved); }, [data.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = Boolean(form && saved && !same(form, saved));
  useDirtyGuard(dirty);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const { space } = await api.saveBathSpace(id, form);
      data.setData((d) => ({ ...d, space }));
      onBathChange({ enabled: space.enabled, stateLabel: space.enabled ? null : 'Hors application' });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const view = useMemo(() => (form && data.data ? sessionHomeView({
    name: bath.name, modules: data.data.space.modules, heroMediaId: form.heroMediaId, media: data.data.media, settings: data.data.settings, lang,
  }) : null), [form, data.data, bath.name, lang]);

  const bar = (
    <PageActionBar
      title="Infos du bain"
      subtitle={<Chip size="small" label={bath.name} />}
      onSave={save}
      saveDisabled={!dirty || busy}
      saveBusy={busy}
      onCancel={() => { setForm(saved); setError(null); }}
      cancelDisabled={!dirty || busy}
    />
  );
  if (!form) {
    return <StudioPage bar={bar}>{data.error ? <ErrorAlert message={data.error.message} onRetry={data.reload} /> : <LoadingState />}</StudioPage>;
  }
  // The server names no field: the refusal goes under the address(es) that do not start with https://.
  const refusedFields = error && error.includes('https://') ? URL_FIELDS.filter((key) => form[key] && !form[key].startsWith('https://')) : [];
  const refused = (key) => refusedFields.includes(key);
  return (
    <StudioPage
      bar={bar}
      preview={<PhonePreview view={view} title={`Aperçu · ${bath.name}`} caption="Ce que verront les clients après « Enregistrer »." lang={lang} onLang={setLang} />}
    >
      {error && !refusedFields.length ? <ErrorAlert message={error} /> : null}
      <Section
        id="enabled"
        title="Application « Mon bain »"
        description="Les clients qui réservent ce bain sans séjour reçoivent, dans leur confirmation, le lien de leur application « Mon bain »."
        action={<Switch checked={form.enabled} onChange={(e) => set({ enabled: e.target.checked })} slotProps={{ input: { 'aria-label': `${bath.name} dans l’application` } }} />}
      >
        {form.enabled ? null : <Typography variant="body2" sx={{ color: 'text.secondary' }}>Coupé : pas de lien, pas de clé de portail ajoutée, rien dans les e-mails.</Typography>}
      </Section>
      <Section id="presentation" title="Présentation">
        <MediaPicker label="Photo de l’accueil" ratio="3:2" mediaId={form.heroMediaId} media={data.data.media} onChange={(heroMediaId) => set({ heroMediaId })} />
      </Section>
      <Section id="adresses" title="Écran de fin de séance">
        <TextField
          label="Adresse des bons cadeaux"
          value={form.giftUrl}
          onChange={(e) => set({ giftUrl: e.target.value })}
          error={refused('giftUrl')}
          helperText={refused('giftUrl') ? error : `« Offrir un bon cadeau », sur l’écran de fin. ${URL_HELP}`}
          fullWidth
        />
        <TextField
          label="Adresse de la réservation du bain"
          value={form.bookUrl}
          onChange={(e) => set({ bookUrl: e.target.value })}
          error={refused('bookUrl')}
          helperText={refused('bookUrl') ? error : `« Réserver une autre séance », sur l’écran de fin. ${URL_HELP}`}
          fullWidth
        />
      </Section>
    </StudioPage>
  );
}
