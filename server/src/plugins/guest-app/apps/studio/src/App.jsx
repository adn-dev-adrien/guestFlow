/**
 * The studio's screens, generic (specs/guest-app/guest-app-studio-subject-interface.md rules 15-17): `/:slug/:id/:screen/*` for a subject with instances
 * (`/logement/2/livret/14`), `/:slug/:screen` for a singleton (`/etablissement/service`). The subjects, their instances and screens are what GuestFlow lists
 * (`GET /studio/subjects`); the former addresses redirect (`/:propertyId/:screen…` → `/logement/…`, `/reglages/…` → `/etablissement/…`, `/reglages/mon-bain` → the first bath);
 * an unknown subject, instance or screen is the empty state with a way back, never a blank page.
 */
import { Navigate, Route, Routes, useLocation, useParams } from 'react-router';
import { Box } from '@mui/material';
import LoadingState from '@guestflow/components/LoadingState';
import ErrorAlert from '@guestflow/components/ErrorAlert';
import EmptyState from '@guestflow/components/EmptyState';
import StudioShell from './components/StudioShell';
import SubjectScreen from './components/SubjectScreen';
import { DirtyGuardProvider, useGuardedNavigate } from './hooks/useDirtyGuard';
import { useLoad } from './hooks/useLoad';
import { api } from './services/api';
import { firstPlace, screenPath, subjectsOf } from './utils/studioPaths';

const NUMERIC = /^\d+$/;
const SETTINGS_SCREENS = ['service', 'pratique', 'application', 'photos'];
const capital = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

function Missing({ title, message }) {
  const go = useGuardedNavigate();
  return <EmptyState title={title} message={message} actionLabel="Retour" onAction={() => go('/')} />;
}

/** The screen the address names — a subject with instances: `/:slug/:id/:screen/*`; a singleton: `/:slug/:screen`. */
function ScreenRoute({ groups, onInstanceChange }) {
  const {
    slug, id, screen, '*': rest,
  } = useParams();
  const { search } = useLocation();
  const subject = subjectsOf(groups).find((s) => s.slug === slug);

  // Rule 16 — `/12/modules` and `/12/livret/3`, the addresses of a lodging before the subjects, are the lodging's.
  if (NUMERIC.test(slug)) {
    const tail = [id, screen, rest].filter((part) => part !== undefined && part !== '').join('/');
    return <Navigate to={`/logement/${slug}/${tail}${search}`} replace />;
  }
  if (!subject) return <Missing title="Écran introuvable" message="Cette adresse ne mène à aucun écran du Studio." />;

  if (subject.singleton) {
    const key = id === undefined ? screen : id;
    if (!subject.screens.some((s) => s.key === key)) return <Missing title="Écran introuvable" message="Cet écran n’existe pas dans le Studio." />;
    return <SubjectScreen key={`${subject.type}/${key}`} subject={subject} instance={null} screenKey={key} sub={null} onInstanceChange={onInstanceChange} />;
  }
  // `/bain/5` — an instance with no screen opens on its first.
  const instanceId = id === undefined ? screen : id;
  const instance = subject.instances.find((i) => i.id === instanceId);
  if (!instance) return <Missing title={`${capital(subject.label.one)} introuvable`} message="Ce lieu n’existe plus dans GuestFlow, ou il a été archivé." />;
  if (id === undefined) return <Navigate to={screenPath(subject, instance.id, subject.screens[0].key)} replace />;
  if (!subject.screens.some((s) => s.key === screen)) return <Missing title="Écran introuvable" message="Cet écran n’existe pas dans le Studio." />;
  return <SubjectScreen key={`${subject.type}/${instance.id}/${screen}`} subject={subject} instance={instance} screenKey={screen} sub={rest || null} onInstanceChange={onInstanceChange} />;
}

function Routing({ groups, onInstanceChange }) {
  const first = firstPlace(groups);
  const bath = subjectsOf(groups).find((s) => s.slug === 'bain');
  const firstBath = bath && bath.instances[0];
  return (
    <StudioShell groups={groups}>
      <Routes>
        <Route
          path="/"
          element={first
            ? <Navigate to={screenPath(first.subject, first.instance.id, first.subject.screens[0].key)} replace />
            : <EmptyState title="Aucun lieu" message="Créer d’abord un logement dans GuestFlow." />}
        />
        {SETTINGS_SCREENS.map((key) => <Route key={key} path={`/reglages/${key}`} element={<Navigate to={`/etablissement/${key}`} replace />} />)}
        <Route path="/reglages/mon-bain" element={<Navigate to={bath && firstBath ? screenPath(bath, firstBath.id, bath.screens[0].key) : '/'} replace />} />
        <Route path="/:slug/:screen" element={<ScreenRoute groups={groups} onInstanceChange={onInstanceChange} />} />
        <Route path="/:slug/:id/:screen/*" element={<ScreenRoute groups={groups} onInstanceChange={onInstanceChange} />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </StudioShell>
  );
}

export default function App() {
  const list = useLoad(() => api.subjects(), []);
  if (!list.data) {
    return (
      <Box sx={{ p: 3 }}>
        {list.error ? <ErrorAlert message={list.error.message} onRetry={list.reload} /> : <LoadingState />}
      </Box>
    );
  }
  const onInstanceChange = (subject, id, patch) => list.setData((d) => ({
    ...d,
    groups: d.groups.map((g) => ({
      ...g,
      subjects: g.subjects.map((s) => (s.type !== subject.type ? s : { ...s, instances: s.instances.map((i) => (i.id === String(id) ? { ...i, ...patch } : i)) })),
    })),
  }));
  return (
    <DirtyGuardProvider>
      <Routing groups={list.data.groups} onInstanceChange={onInstanceChange} />
    </DirtyGuardProvider>
  );
}
