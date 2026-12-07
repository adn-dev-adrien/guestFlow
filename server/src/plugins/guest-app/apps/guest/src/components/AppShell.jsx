/**
 * AppShell — the frame of every screen (rule 51, §6.4 `TabBar` / `NavRail`): a bottom tab bar on the phone,
 * a navigation rail from 900 px, the floating cart bar on the phone's home and shop, and the offline banner.
 * The entries follow the lodging's modules (rule 11bis): no « Boutique » tab where the shop is off.
 *
 * specs/guest-app/guest-app-feedback-4-14.md rule 12 — Accueil · Portail · Domotique · Livret · Boutique · Commandes, each only when its module is usable now
 * (Portail: the gate tile is `active` or `demo`; Domotique: its tile is open, never locked). Six at most, labels at 10 px when six. Portail does what its home tile
 * does: it opens the gate app, or the demo's keypad on the home. The farewell screen (rules 9c-9d) has no bar.
 *
 * Props: `children` (the screen), `register` ('day' | 'night'), `layout` ({ wide, desk }), `appName`.
 */
import { NavLink, useLocation, useNavigate } from 'react-router';
import Icon from './Icon';
import CartBar from './CartBar';
import OfflineBanner from './OfflineBanner';
import DemoBar from './DemoBar';
import { useModules, useSession } from '../hooks/useSession';
import { useCart } from '../hooks/useCart';
import { useOnline } from '../hooks/useOnline';
import { useT } from '../i18n';
import { hasEnded } from '../utils/stayState';

const SECTION_OF = [
  ['/livret', 'booklet'], ['/boutique', 'shop'], ['/panier', 'shop'], ['/commandes', 'orders'], ['/domotique', 'smartHome'],
];

export function sectionOf(pathname) {
  const hit = SECTION_OF.find(([prefix]) => pathname.startsWith(prefix));
  return hit ? hit[1] : 'home';
}

/** `gate`: the gate tile of `/me` (`{ state, url? }`) or null. A tab with `to` is a link, one with `action` opens the gate like its tile. */
export function tabsOf(has, gate = null, { session = false } = {}) {
  const gateUsable = Boolean(gate) && (gate.state === 'active' || gate.state === 'demo');
  return [
    { key: 'home', to: '/', icon: 'home', label: 'nav.home' },
    gateUsable && { key: 'gate', action: 'gate', icon: 'gate', label: 'nav.gate' },
    has('home') && { key: 'smartHome', to: '/domotique', icon: 'smartHome', label: 'nav.smartHome' },
    has('booklet') && { key: 'booklet', to: '/livret', icon: 'booklet', label: 'nav.booklet' },
    has('shop') && { key: 'shop', to: '/boutique', icon: 'shop', label: 'nav.shop' },
    has('orders') && { key: 'orders', to: '/commandes', icon: 'orders', label: session ? 'nav.sessionOrders' : 'nav.orders' },
  ].filter(Boolean);
}

export default function AppShell({ children, layout, appName }) {
  const t = useT();
  const { has } = useModules();
  const { me } = useSession();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const online = useOnline();
  const cart = useCart();
  const current = sectionOf(pathname);
  const gate = me && (me.tiles || []).find((tile) => tile.key === 'gate' && !tile.locked);
  const tabs = tabsOf(has, gate, { session: Boolean(me && me.kind === 'session') });
  const openGate = () => {
    if (gate.state === 'active' && gate.url) window.open(gate.url, '_blank', 'noopener');
    else if (gate.state === 'demo') navigate('/', { state: { open: 'gate' } });
  };
  const items = tabs.map((tab) => (tab.action ? (
    <button key={tab.key} type="button" className="tab" onClick={openGate}>
      <Icon name={tab.icon} />
      {t(tab.label)}
    </button>
  ) : (
    <NavLink key={tab.key} to={tab.to} className="tab" aria-current={current === tab.key ? 'page' : undefined}>
      <Icon name={tab.icon} />
      {t(tab.label)}
    </NavLink>
  )));
  const farewell = pathname === '/' && hasEnded(me);
  const showCartBar = !layout.wide && has('shop') && cart && cart.count > 0 && (pathname === '/' || pathname === '/boutique');
  const mono = ((appName || 'S').trim().split(/\s+/).pop() || 'S')[0];
  return (
    <>
      {me && me.demo ? <DemoBar demo={me.demo} lodging={me.lodging} /> : null}
      <div className={`shell${farewell ? ' bare' : ''}`}>
        {layout.wide && !farewell ? <nav className="rail" aria-label={t('nav.label')}><span className="mono" aria-hidden="true">{mono}</span>{items}</nav> : null}
        <main className="main">{children}</main>
      </div>
      {!layout.wide && !farewell ? <nav className={`tabbar${tabs.length >= 6 ? ' six' : ''}`} aria-label={t('nav.label')}>{items}</nav> : null}
      {showCartBar ? <CartBar count={cart.count} totalLabel={cart.quote ? cart.quote.totalLabel : null} onOpen={() => navigate('/panier')} /> : null}
      {!online ? <OfflineBanner /> : null}
    </>
  );
}
