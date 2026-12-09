// Shared fixtures of the studio's suites (one file per subject, CLAUDE.md §9).
import { useState } from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import theme from '@guestflow/theme';
import PageActionBar from '@guestflow/components/PageActionBar';
import { DirtyGuardProvider } from '../hooks/useDirtyGuard';
import { MediaContext } from '../components/MediaDialog';

export function renderStudio(ui, { route = '/' } = {}) {
  return render(
    <ThemeProvider theme={theme}>
      <MemoryRouter initialEntries={[route]}>
        <DirtyGuardProvider>{ui}</DirtyGuardProvider>
      </MemoryRouter>
    </ThemeProvider>,
  );
}

/** A field descriptor as `GET …/screens/:screen` sends it. */
export const field = (over) => ({
  key: 'f', type: 'text', label: 'Champ', help: null, value: '', constraints: {}, readOnly: false, link: null, visibleWhen: null, hidden: false, props: {}, ...over,
});

/** A screen descriptor. */
export const screen = (over = {}) => ({
  key: 'infos', title: 'Infos', icon: 'info', chip: 'La Granja', previewTitle: null, save: 'bar', preview: null, savedMessage: null, actions: [], sections: [], subject: { type: 'lodging', id: '1', slug: 'logement' }, ...over,
});

export const section = (fields, over = {}) => ({
  key: 's', title: null, description: null, toggle: null, offNote: null, fields, ...over,
});

/** The `ctx` a composite renderer is offered, with the pieces a test usually watches as `vi.fn`s. */
export function fakeCtx(over = {}) {
  return {
    name: 'La Granja',
    draft: {},
    dirty: false,
    busy: false,
    shared: {},
    media: [],
    sub: null,
    base: '/logement/1/livret',
    previewRef: { current: null },
    set: () => {},
    rebase: () => {},
    getField: () => undefined,
    fieldsOfType: () => [],
    setShared: () => {},
    setBusy: () => {},
    setBar: () => {},
    setBarActions: () => {},
    setFocus: () => {},
    refreshPreview: () => {},
    refresh: async () => {},
    op: async () => ({}),
    uploadMedia: async () => ({}),
    runAction: () => {},
    navigate: () => {},
    fail: () => {},
    notify: () => {},
    ...over,
  };
}

/** Renders `children` with the screen's media and the page bar a field sets through `ctx.setBar`. */
export function BarHost({ children, media = [] }) {
  const [bar, setBar] = useState(null);
  return (
    <MediaContext.Provider value={{ library: media, upload: async () => ({}) }}>
      {bar ? <PageActionBar {...bar} /> : null}
      {children(setBar)}
    </MediaContext.Provider>
  );
}

/** `GET /studio/subjects` for a lodging, a bath and the establishment (the screens each lists). */
const LODGING_SCREENS = [{ key: 'modules', title: 'Modules', icon: 'modules' }, { key: 'infos', title: 'Infos du logement', icon: 'info' }, { key: 'livret', title: 'Livret', icon: 'booklet' }];
export const GROUPS = [
  {
    key: 'places',
    title: 'Lieux',
    subjects: [
      {
        type: 'lodging', slug: 'logement', label: { one: 'logement', many: 'Logements' }, icon: 'home', singleton: false, screens: LODGING_SCREENS,
        instances: [{ id: '1', name: 'La Granja', enabled: true, stateLabel: null }, { id: '2', name: 'L’Estiva', enabled: false, stateLabel: 'Hors application' }],
      },
      {
        type: 'bath', slug: 'bain', label: { one: 'bain', many: 'Bains' }, icon: 'bath', singleton: false, screens: [{ key: 'modules', title: 'Modules', icon: 'modules' }, { key: 'infos', title: 'Infos du bain', icon: 'info' }],
        instances: [{ id: '5', name: 'Bain nordique', enabled: true, stateLabel: null }],
      },
    ],
  },
  {
    key: 'settings',
    title: 'Réglages',
    subjects: [{
      type: 'establishment', slug: 'etablissement', label: { one: 'établissement', many: 'Établissement' }, icon: 'info', singleton: true, instances: [],
      screens: [{ key: 'service', title: 'Service', icon: 'service' }, { key: 'photos', title: 'Photos', icon: 'photos' }],
    }],
  },
];
