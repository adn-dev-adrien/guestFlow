/**
 * PreviewApp — what the studio's phone frame shows (specs/guest-app/guest-app-studio-subject-interface.md rules 18-23). The studio posts the preview MODEL GuestFlow
 * answered for the draft (`{ source: 'guestflow-studio', build, model, lang, night }`); this page draws it with the guest app's own components, so the preview cannot
 * drift from what guests see. Nothing here fetches and nothing here is a sample: the stay or session on the card, the tiles, the tabs, the words are the model's.
 *
 * Models (`model.kind`): `home` (hero, the card — `StayCard` or `SessionCard` by `card.kind` — and the tiles), `page` (a booklet page), `shop` (the catalogue),
 * `smartHome` (the « Domotique » page: `data` is the server's payload, drawn by the guest page's own body), `bedPlan` (the guest's « Couchages » editor, every save inert), `estate` (a card of the estate map).
 *
 * Rule 23: the message carries the Studio build's id; a frame of another build reloads itself (once per id) before drawing.
 */
import { useEffect, useMemo, useState } from 'react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { cssVars, muiTheme } from '@guest/theme';
import { LangContext, translate } from '@guest/i18n';
import { SessionContext } from '@guest/hooks/useSession';
import { ToastProvider } from '@guest/components/Toast';
import HeroHeader from '@guest/components/HeroHeader';
import SessionCard from '@guest/components/SessionCard';
import StayCard from '@guest/components/StayCard';
import QuickTile from '@guest/components/QuickTile';
import HomeTiles from '@guest/components/HomeTiles';
import Photo from '@guest/components/Photo';
import Icon from '@guest/components/Icon';
import AppBar from '@guest/components/AppBar';
import ProductCard from '@guest/components/ProductCard';
import { BlockList } from '@guest/components/BlockRenderer';
import { SmartHomeBody } from '@guest/pages/HomeAutomationPage';
import { BedPlanEditor } from '@guest/pages/BedPlanPage';
import defaultHero from '@guest-public/img/hero-domaine.jpg';

export const MESSAGE_SOURCE = 'guestflow-studio';
/* global __STUDIO_BUILD_ID__ */
export const BUILD_ID = typeof __STUDIO_BUILD_ID__ === 'string' ? __STUDIO_BUILD_ID__ : 'dev';
const RELOADED_KEY = 'guestflow-studio-preview-reloaded';

const noop = () => {};
const noSave = async () => {};

/** The frame's own page; `reload` is what rule 23 does with a message of another build. */
export const frame = { reload: () => window.location.reload() };

/** A frame whose build differs from the Studio's reloads itself, once per build id so a stale Studio cannot make it loop. */
function reloadIfStale(build) {
  if (!build || build === BUILD_ID) return false;
  try {
    if (window.sessionStorage.getItem(RELOADED_KEY) === build) return false;
    window.sessionStorage.setItem(RELOADED_KEY, build);
  } catch { /* no storage: reload anyway, once per page life */ }
  frame.reload();
  return true;
}

function Home({ model }) {
  const { card } = model;
  return (
    <div className="scroll">
      <HeroHeader photo={model.hero.url || defaultHero} brand={model.brand.title} brandSub={model.brand.sub} eyebrow={model.eyebrow} title={model.greeting} />
      {card.kind === 'session' ? <SessionCard card={card} onExtend={noop} /> : <StayCard {...card} />}
      {model.tiles.length ? (
        <HomeTiles
          tiles={model.tiles}
          wide={false}
          renderTile={(tile, copyProps) => <QuickTile key={tile.key} icon={tile.icon} label={tile.label} external={tile.external} onClick={noop} {...copyProps} />}
        />
      ) : <p className="pv-empty">{model.emptyLabel}</p>}
    </div>
  );
}

function Page({ model, t }) {
  const { page } = model;
  if (!page) return <div className="scroll"><p className="pv-empty">{model.emptyLabel}</p></div>;
  return (
    <div className="scroll">
      <Photo src={page.cover ? page.cover.url : null} sizes={page.cover ? page.cover.sizes : null} scrim className="cover">
        <button type="button" className="back bk" aria-label={t('common.back')} tabIndex={-1}><Icon name="back" /></button>
        <div className="in"><p className="eb">{model.eyebrow}</p><h1>{page.title}</h1></div>
      </Photo>
      <BlockList blocks={page.blocks} onNavigate={noop} onCopy={noop} />
      {model.nextTitle ? (
        <button type="button" className="next" tabIndex={-1}>
          <span><small>{t('booklet.next')}</small><b>{model.nextTitle}</b></span>
          <Icon name="chev" />
        </button>
      ) : null}
      <p className="cached"><Icon name="check" />{t('booklet.offline')}</p>
    </div>
  );
}

function Shop({ model }) {
  return (
    <div className="scroll">
      <AppBar title={model.title} />
      <div className="pad">
        {!model.categories.length ? <p className="pv-empty">{model.emptyLabel}</p> : null}
        {model.categories.map((c) => (
          <section className="cat" key={c.name} aria-label={c.name}>
            <h2>{c.name}</h2>
            <div className="grid">
              {c.items.map((item) => <ProductCard key={`${item.kind}:${item.id}`} item={item} onOpen={noop} onAdd={noop} />)}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

function SmartHome({ model }) {
  return (
    <div className="scroll smart-home">
      <AppBar title={model.title} back={noop} />
      {model.data ? <SmartHomeBody data={model.data} lodging={{ name: model.eyebrow, heroUrl: model.hero.url || defaultHero }} /> : null}
    </div>
  );
}

/** The guest's own editor, restarted from free beds when the plan changes, on the floor that changed; a language or day / night change keeps the taps. */
function BedPlan({ model }) {
  const floors = model.data ? model.data.floors : [];
  const key = JSON.stringify(floors);
  const [seen, setSeen] = useState({ key, floors, start: 0 });
  if (seen.key !== key) {
    const changed = floors.findIndex((f, i) => JSON.stringify(f) !== JSON.stringify(seen.floors[i]));
    // A floor just added wins: naming the second one also names the first (rule 42).
    const added = floors.length > seen.floors.length;
    setSeen({ key, floors, start: changed >= 0 && !added ? changed : Math.max(0, floors.length - 1) });
  }
  if (!model.data) return <div className="scroll"><p className="pv-empty">{model.emptyLabel}</p></div>;
  return (
    <BedPlanEditor
      key={key}
      data={model.data}
      startFloor={seen.start}
      draftKey={null}
      save={noSave}
      reload={noop}
      restart={noop}
      onMoreTravellers={noop}
      suggestFn={async () => model.data.suggestion}
    />
  );
}

/** A card of the estate as its sheet shows it, fully raised (guest-app-estate-map rule 23). */
function Estate({ model }) {
  const { card } = model;
  return (
    <div className="scroll">
      <div className="est-head" style={{ paddingTop: 20 }}><div className="est-title"><div><h2>{card.title}</h2>{card.teaser ? <p>{card.teaser}</p> : null}</div></div></div>
      {card.cover && card.cover.url ? <img className="est-cover" src={card.cover.url} alt={card.cover.alt || ''} /> : null}
      <div className="est-body"><BlockList blocks={card.blocks} onNavigate={noop} onCopy={noop} /></div>
    </div>
  );
}

const SCREENS = {
  home: Home, page: Page, shop: Shop, smartHome: SmartHome, bedPlan: BedPlan, estate: Estate,
};

export default function PreviewApp() {
  const [message, setMessage] = useState(null);
  useEffect(() => {
    const receive = (event) => {
      const data = event.data;
      if (event.origin !== window.location.origin || !data || data.source !== MESSAGE_SOURCE || !data.model) return;
      if (reloadIfStale(data.build)) return;
      setMessage(data);
    };
    window.addEventListener('message', receive);
    if (window.parent !== window) window.parent.postMessage({ source: MESSAGE_SOURCE, ready: true }, window.location.origin);
    return () => window.removeEventListener('message', receive);
  }, []);

  const model = message ? message.model : null;
  const lang = (message && message.lang) || 'fr';
  const register = message && message.night ? 'night' : 'day';
  const theme = useMemo(() => muiTheme(register), [register]);
  const vars = useMemo(() => cssVars(register), [register]);
  const session = useMemo(() => ({
    lang, night: register === 'night', lodging: { name: model ? model.eyebrow : '' }, chooseLang: noop, toggleNight: noop,
  }), [lang, register, model]);
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);

  const t = (key, vars2) => translate(lang, key, vars2);
  const Screen = model ? SCREENS[model.kind] : null;
  return (
    <LangContext.Provider value={lang}>
      <SessionContext.Provider value={session}>
        <ThemeProvider theme={theme}>
          <MemoryRouter>
            <ToastProvider>
              <div className={`app${register === 'night' ? ' night' : ''}`} style={vars} lang={lang}>
                <div className="shell"><main className="main">{Screen ? <Screen model={model} t={t} /> : null}</main></div>
                {model && model.tabs.length ? (
                  <nav className="tabbar" aria-label={t('nav.label')}>
                    {model.tabs.map((tab) => (
                      <span key={tab.key} className="tab" aria-current={model.activeTab === tab.key ? 'page' : undefined}><Icon name={tab.icon} />{tab.label}</span>
                    ))}
                  </nav>
                ) : null}
              </div>
            </ToastProvider>
          </MemoryRouter>
        </ThemeProvider>
      </SessionContext.Provider>
    </LangContext.Provider>
  );
}
