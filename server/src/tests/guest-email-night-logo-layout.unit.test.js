// specs/emails/guest-email-branding.md rules 4bis and 6 (loop R15, 2026-11-28) — in the dark block the white logo tile counts its padding inside the column (border-box), and the night logo
// is reduced to 56 px on a phone like the day one: the phone rule comes after the dark block, scoped to the dark scheme, so it wins at equal specificity.
const test = require('node:test');
const assert = require('node:assert/strict');

const { renderGuestEmailHtml } = require('../domains/emails/utils/guestEmailHtml');

const logo = (src) => ({ src, width: 600, height: 300 });
const style = (html) => html.match(/<style>(.*?)<\/style>/s)[1];

test('rule 4bis: the dark logo tile is border-box, so its 10 px padding stays inside the column', () => {
  const css = style(renderGuestEmailHtml({ text: 'Bonjour', heading: 'Solio', logo: { day: logo('cid:d') } }));
  assert.match(css, /\.gf-logo-tile\{box-sizing:border-box !important;/);
});

test('rule 6: the night logo is capped at 56 px on a phone in the dark scheme, after the dark block that sets 72 px', () => {
  const css = style(renderGuestEmailHtml({ text: 'Bonjour', heading: 'Solio', logo: { day: logo('cid:d'), night: logo('cid:n') } }));
  const phone = '@media (max-width:600px) and (prefers-color-scheme: dark){.gf-logo-night{max-height:56px !important}}';
  assert.ok(css.includes(phone), 'the phone rule of the night logo');
  assert.ok(css.indexOf(phone) > css.indexOf('.gf-logo-night{display:block !important;max-height:72px !important'), 'after the dark block, so it wins');
});
