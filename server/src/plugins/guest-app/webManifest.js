/**
 * The guest app's install manifest (specs/guest-app/guest-app.md rule 52), served by `GET /public/v1/guest/manifest.webmanifest`:
 * the app name is the studio's setting, the colours the §6.1 tokens (theme fir-green, paper ground). The icons are
 * the guest app's own files under `/icons/` on the guest host.
 */

const THEME = '#2E3B2A';
const BACKGROUND = '#F5F0E6';

// What the install card promises, from the modules some enabled lodging shows (never a fixed list: a lodging without a gate does not promise one).
const PROMISE = Object.freeze({
  fr: { gate: 'le portail', shop: 'la boutique', booklet: 'le livret', soliomap: 'les activités', places: 'les adresses pratiques', home: 'la maison connectée' },
  en: { gate: 'the gate', shop: 'the shop', booklet: 'the guide', soliomap: 'activities', places: 'useful addresses', home: 'the smart home' },
});

function descriptionOf(modules, lang) {
  const words = PROMISE[lang] || PROMISE.fr;
  const list = Object.keys(words).filter((key) => modules.includes(key)).map((key) => words[key]);
  const [last, ...before] = list.reverse();
  const joined = before.length ? `${before.reverse().join(', ')} ${lang === 'en' ? 'and' : 'et'} ${last}` : last;
  if (!joined) return lang === 'en' ? 'Your stay.' : 'Votre séjour.';
  const sentence = lang === 'en' ? `${joined} of your stay.` : `${joined} de votre séjour.`;
  return sentence[0].toUpperCase() + sentence.slice(1);
}

function webManifest({ appName, modules = [], lang = 'fr' }) {
  const name = String(appName || '').trim();
  return {
    id: '/',
    name,
    short_name: name.slice(0, 12),
    description: descriptionOf(modules, lang),
    lang: lang === 'en' ? 'en' : 'fr',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    theme_color: THEME,
    background_color: BACKGROUND,
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}

module.exports = { BACKGROUND, THEME, webManifest };
