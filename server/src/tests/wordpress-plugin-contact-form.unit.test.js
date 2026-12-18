// specs/site/site-welcome-badges-groups-contact.md rules 20-27 and 34 — the `[guestflow_contact]` form of the WordPress
// connector. PHP is not run here, so what the suite can pin is the shape that makes the rules true (server-rendered markup,
// the nonce-checked proxy route, the strings and their English) and the behaviour of assets/contact-form.js, which runs in a
// VM over a small stand-in for the page: pre-selection from `?objet=`, the fold, the checks, the proof, the send, the states.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PLUGIN = path.join(__dirname, '..', '..', '..', 'integrations', 'wordpress', 'guestflow-booking');
const read = (...p) => fs.readFileSync(path.join(PLUGIN, ...p), 'utf8');
const shortcodes = read('includes', 'class-gf-shortcodes.php');
const blocks = read('includes', 'class-gf-blocks.php');
const proxy = read('includes', 'class-gf-rest-proxy.php');
const po = read('languages', 'guestflow-booking-en_GB.po');
const source = read('assets', 'contact-form.js');
const css = read('assets', 'contact-form.css');

// ── the connector, as the site holds it ──────────────────────────────────────────────────────────

test('rule 34: the shortcode is registered, renders the form server-side, hidden, with a <noscript> line (rule 26)', () => {
  assert.match(shortcodes, /add_shortcode\('guestflow_contact', \[\$this, 'render_contact'\]\)/);
  const render = /public function render_contact[\s\S]*?\n    }\n/.exec(shortcodes)[0];
  assert.match(render, /'capacity' => '', 'email' => '', 'phone' => ''/);
  assert.match(render, /<form class="gf-contact-form__form" novalidate hidden>/, 'without JavaScript the form never shows');
  assert.match(render, /<noscript><p class="gf-contact-form__noscript">/);
  assert.match(render, /Pour nous écrire, utilisez l’adresse %1\$s ou appelez le %2\$s\./);
  assert.match(render, /wp_enqueue_script\('gf-contact-form'\)/);
  for (const name of ['firstName', 'lastName', 'email', 'phone', 'arrival', 'departure', 'guests', 'message']) {
    assert.ok(render.includes(`$field('${name}'`), name);
  }
  assert.match(render, /name="website"[^>]*tabindex="-1"[^>]*autocomplete="off"/, 'the honeypot of rule 29');
  assert.match(render, /maxlength="80"/);
  assert.match(render, /maxlength="2000"/);
  assert.match(render, /'question' => __\('Une question'/);
  assert.match(render, /'group'\s+=> __\('Un séjour à plusieurs'/);
  assert.match(render, /'estate'\s+=> __\('Tout le domaine'/);
  assert.match(render, /Vos coordonnées servent uniquement à vous répondre\./);
});

test('rule 34: neutral gf-contact-form__ classes, no colour of its own beyond the engine\'s tokens', () => {
  const classes = new Set([...css.matchAll(/\.(gf-[a-z-]+(?:__[a-z-]+)?)/g)].map((m) => m[1]));
  assert.ok([...classes].every((c) => c.startsWith('gf-contact-form')), [...classes].join(', '));
  const colours = (css.match(/#[0-9a-f]{3,8}\b|rgba?\([^)]*\)/gi) || []).filter((c) => !/^#fff(fff)?$/i.test(c));
  assert.deepEqual(colours, []);
  assert.doesNotMatch(css, /:hover/, 'hover is the site\'s to style');
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(blocks, /wp_register_style\('gf-contact-form', GF_BOOKING_URL \. 'assets\/contact-form\.css'/);
  assert.match(blocks, /wp_register_script\('gf-contact-form', GF_BOOKING_URL \. 'assets\/contact-form\.js', \['gf-runtime', 'gf-pow'\]/, 'it reuses the booking request\'s proof of work');
});

test('rules 28-29, 34: a nonce-checked proxy route forwards only the form\'s fields, and the page\'s language', () => {
  assert.match(proxy, /\['POST', '\/contact-messages', 'nonce', 'own', 'post_contact_message'\]/);
  const handler = /public function post_contact_message[\s\S]*?\n    }\n/.exec(proxy)[0];
  for (const f of ['subject', 'firstName', 'lastName', 'email', 'phone', 'arrival', 'departure', 'guests', 'message', 'website']) {
    assert.ok(handler.includes(`'${f}'`), f);
  }
  assert.match(handler, /GF_Language::current\(\)/);
  assert.match(handler, /->post\('\/contact-messages'/);
  assert.doesNotMatch(handler, /X-GuestFlow-Visitor-IP|REMOTE_ADDR/, 'the visitor reaches GuestFlow through the API client\'s headers, as for booking requests');
  const client = read('includes', 'class-gf-api-client.php');
  assert.match(client, /'X-GuestFlow-Visitor-IP' => self::visitor_ip\(/);
});

test('rule 34: the version moves with the release, in the three places the release reads', () => {
  const main = read('guestflow-booking.php');
  // The form shipped in 1.29.0; a later version carries it on, the three places still agreeing.
  const header = /^ \* Version:\s+(\d+)\.(\d+)\.(\d+)$/m.exec(main);
  const [major, minor] = header.slice(1).map(Number);
  assert.ok(major > 1 || (major === 1 && minor >= 29), `1.29.0 or later: ${header[0]}`);
  const version = header.slice(1).join('.');
  assert.ok(main.includes(`define('GF_BOOKING_VERSION', '${version}');`));
  assert.ok(read('readme.txt').includes(`Stable tag: ${version}\n`));
  assert.match(read('readme.txt'), /= 1\.29\.0 =\n\* Nouveau shortcode `\[guestflow_contact\]`/);
});

test('rules 24-25, 34: every string the form shows is declared and has its English', () => {
  const unescape = (s) => s.replace(/\\'/g, "'");
  const translated = new Set([...po.matchAll(/^msgid "(.*)"\nmsgstr "(.+)"$/gm)].map((m) => m[1]));
  const declared = new Map([...blocks.matchAll(/'(contact[A-Za-z]+)'\s*=>\s*__\('((?:[^'\\]|\\.)*)'/g)].map((m) => [m[1], unescape(m[2])]));
  const used = new Set([...source.matchAll(/GF\.t\('(contact[A-Za-z]+)'/g)].map((m) => m[1]));
  const keys = [...source.matchAll(/'(contact(?:Err|Placeholder)[A-Za-z]+)'/g)].map((m) => m[1]);
  [...used, ...keys].forEach((k) => assert.ok(declared.has(k), `${k} is not declared in runtime_config`));
  declared.forEach((french, key) => assert.ok(translated.has(french), `${key}: « ${french} » has no English`));
  const render = /public function render_contact[\s\S]*?\n    }\n/.exec(shortcodes)[0];
  const rendered = [...render.matchAll(/__\('((?:[^'\\]|\\.)*)', 'guestflow-booking'\)/g)].map((m) => unescape(m[1]));
  assert.ok(rendered.length >= 15);
  rendered.forEach((french) => assert.ok(translated.has(french), `« ${french} » has no English`));
  assert.doesNotMatch(source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''), /[éèêàçôîù]/i, 'no French literal left in the script');
});

// ── the script, over a stand-in page ─────────────────────────────────────────────────────────────

class El {
  constructor(name = '', value = '') {
    this.name = name; this.value = value; this.attrs = {}; this.listeners = {}; this.hidden = false;
    this.textContent = ''; this.disabled = false; this.checked = false; this.placeholder = ''; this.children = [];
    this.classes = new Set(); this.map = {};
    this.classList = { add: (c) => this.classes.add(c), remove: (c) => this.classes.delete(c), contains: (c) => this.classes.has(c) };
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  appendChild(c) { this.children.push(c); if (c.text !== undefined) this.textContent += c.text; else if (c.textContent) this.textContent += c.textContent; return c; }
  querySelector(sel) { return this.map[sel] || null; }
  focus() { El.focused = this; }
  fire(type, event = {}) { (this.listeners[type] || []).forEach((fn) => fn({ target: this, preventDefault() {}, ...event })); }
  get firstChild() { return this.children[0]; }
}

function page({ search = '', capacity = 26, email = 'contact@domaine.test', responses = [] } = {}) {
  El.focused = null;
  const el = (name, value) => new El(name, value);
  const form = el('form'); form.hidden = true;
  // A radio group: checking one unchecks the others, as the browser does.
  const subjects = ['question', 'group', 'estate'].map((v) => el('subject', v));
  subjects.forEach((r) => {
    let on = r.value === 'question';
    Object.defineProperty(r, 'checked', { get: () => on, set: (v) => { if (v) subjects.forEach((o) => { o.checked = false; }); on = Boolean(v); } });
  });
  const names = ['firstName', 'lastName', 'email', 'phone', 'arrival', 'departure', 'guests', 'message', 'website'];
  form.elements = {};
  names.forEach((n) => { form.elements[n] = el(n); });
  const boxes = {};
  ['firstName', 'lastName', 'email', 'phone', 'arrival', 'departure', 'guests', 'message'].forEach((n) => {
    const box = el(); const err = el(); err.id = `${n}-error`; err.hidden = true; box.map['[data-gf-error]'] = err; boxes[n] = { box, err };
    form.map[`[data-gf-field="${n}"]`] = box;
  });
  const submit = el(); submit.textContent = 'Envoyer'; form.map['.gf-contact-form__submit'] = submit;
  form.map['input[name="subject"]:checked'] = null;
  form.querySelector = (sel) => {
    if (sel === 'input[name="subject"]:checked') return subjects.find((r) => r.checked) || null;
    const m = /^input\[name="subject"\]\[value="(\w+)"\]$/.exec(sel);
    if (m) return subjects.find((r) => r.value === m[1]) || null;
    return form.map[sel] || null;
  };
  form.reset = () => { Object.values(form.elements).forEach((c) => { c.value = ''; }); subjects.forEach((r) => { r.checked = r.value === 'question'; }); };
  const done = el(); done.hidden = true; done.map['[data-gf-done-text]'] = el(); done.map['.gf-contact-form__done-title'] = el();
  const moreInner = el(); const more = el(); more.map['.gf-contact-form__more-inner'] = moreInner; more.attrs['data-open'] = '0';
  const hint = el(); hint.hidden = true; const status = el(); status.hidden = true; const again = el();
  const root = el(); root.attrs = { 'data-capacity': String(capacity), 'data-email': email, 'data-phone': '04 75 00 00 00' };
  Object.assign(root.map, {
    '.gf-contact-form__form': form, '[data-gf-done]': done, '[data-gf-more]': more, '[data-gf-hint]': hint, '[data-gf-status]': status, '.gf-contact-form__again': again,
  });

  const calls = [];
  const queue = responses.slice();
  const strings = {
    contactErrFirstName: 'ERR first', contactErrLastName: 'ERR last', contactErrEmail: 'ERR email', contactErrPhone: 'ERR phone', contactErrPast: 'ERR past',
    contactErrDeparture: 'ERR departure', contactErrGuests: 'ERR guests', contactErrMessage: 'ERR message', contactHintAbove: 'Above %d: tell us more',
    contactPlaceholderQuestion: 'PH question', contactPlaceholderGroup: 'PH group', contactPlaceholderEstate: 'PH estate',
    contactSent: 'Thanks %s, reply to %s', contactFailed: 'Failed, write to %s', contactFailedNoMail: 'Failed', verifying: 'Vérification…', sending: 'Envoi…',
  };
  const GF = {
    t(key, ...args) { let i = 0; return (strings[key] || key).replace(/%[sd]/g, () => args[i++]); },
    api(method, route, body) {
      calls.push({ method, route, body: body && JSON.parse(JSON.stringify(body)) });
      if (route === '/booking-requests/challenge') return Promise.resolve({ status: 200, body: { data: { salt: 'abcd', difficulty: 0, challengeId: 'c' } } });
      return Promise.resolve(queue.shift() || { status: 201, body: { data: { received: true } } });
    },
  };
  const context = {
    window: { GFBooking: GF, location: { search } }, document: { readyState: 'complete', querySelectorAll: () => [root], createTextNode: (text) => ({ text }), createElement: () => { const a = el(); a.setAttribute = (k, v) => { a[k] = v; }; return a; } },
    Intl, Promise, setTimeout: (fn) => { fn(); return 0; }, Date, parseInt, Object, Array, Math, RegExp, encodeURIComponent, decodeURIComponent, String, Number,
  };
  vm.createContext(context);
  vm.runInContext(read('assets', 'pow.js'), context);
  context.window.GFPow = context.GFPow;
  // The shared runtime brings GF.proof() and the helpers the form calls; the stand-in keeps its own strings and its own api.
  const { t, api } = GF;
  vm.runInContext(read('assets', 'runtime.js'), context);
  GF.t = t;
  GF.api = api;
  vm.runInContext(source, context);
  const tick = async () => { for (let i = 0; i < 12; i += 1) await new Promise((r) => setImmediate(r)); };
  return { form, subjects, moreInner, more, boxes, submit, done, hint, status, again, calls, tick, root, GF };
}

const fill = (p, over = {}) => {
  const values = { firstName: 'Camille', lastName: 'Martin', email: 'camille@example.com', message: 'Bonjour', ...over };
  Object.entries(values).forEach(([k, v]) => { p.form.elements[k].value = v; });
};
const send = async (p) => { p.form.fire('submit'); await p.tick(); };
const choose = (p, value) => { p.subjects.forEach((r) => { r.checked = r.value === value; }); p.form.fire('change', { target: p.subjects.find((r) => r.value === value) }); };
const posts = (p) => p.calls.filter((c) => c.route === '/contact-messages');

test('rule 21: the form opens on « Une question », dates folded away from the keyboard, with that choice\'s placeholder', () => {
  const p = page();
  assert.equal(p.form.hidden, false);
  assert.equal(p.subjects.find((r) => r.checked).value, 'question');
  assert.equal(p.more.getAttribute('data-open'), '0');
  assert.equal(p.moreInner.getAttribute('inert'), '');
  assert.equal(p.form.elements.message.placeholder, 'PH question');
});

test('rule 23: ?objet=groupe|domaine selects the chip and opens the dates; question is the default; an unknown value is ignored', () => {
  const group = page({ search: '?objet=groupe' });
  assert.equal(group.subjects.find((r) => r.checked).value, 'group');
  assert.equal(group.more.getAttribute('data-open'), '1');
  assert.equal(group.moreInner.getAttribute('inert'), null);
  assert.equal(group.form.elements.message.placeholder, 'PH group');
  assert.equal(page({ search: '?a=1&objet=domaine#ecrire' }).subjects.find((r) => r.checked).value, 'estate');
  for (const search of ['?objet=nimportequoi', '?objet=constructor', '?objet=%E0%A4%A', '']) {
    const p = page({ search });
    assert.equal(p.subjects.find((r) => r.checked).value, 'question', search);
    assert.equal(p.more.getAttribute('data-open'), '0');
  }
});

test('rule 21: the chips fold the dates in and out, and the placeholder follows', () => {
  const p = page();
  choose(p, 'estate');
  assert.equal(p.more.getAttribute('data-open'), '1');
  assert.equal(p.form.elements.message.placeholder, 'PH estate');
  choose(p, 'question');
  assert.equal(p.more.getAttribute('data-open'), '0');
  assert.equal(p.moreInner.getAttribute('inert'), '');
});

test('rule 22: above the capacity the form does not refuse, it says a little more is welcome in the message; none without `capacity`', () => {
  const p = page({ search: '?objet=domaine', capacity: 26 });
  p.form.elements.guests.value = '27';
  p.form.fire('input', { target: p.form.elements.guests });
  assert.equal(p.hint.hidden, false);
  assert.equal(p.hint.textContent, 'Above 26: tell us more');
  p.form.elements.guests.value = '26';
  p.form.fire('input', { target: p.form.elements.guests });
  assert.equal(p.hint.hidden, true);
  const none = page({ capacity: 0 });
  none.form.elements.guests.value = '80';
  assert.doesNotThrow(() => none.form.fire('input', { target: none.form.elements.guests }));
});

test('rules 24, 21: faulty fields show their sentence under them, the first takes the focus, nothing is lost, nothing is sent', async () => {
  const p = page({ search: '?objet=groupe' });
  fill(p, { firstName: '', lastName: '', email: 'jo@', phone: '12', message: 'a', arrival: '2020-01-01', departure: '2020-01-01', guests: '0' });
  await send(p);
  const shown = Object.entries(p.boxes).filter(([, b]) => !b.err.hidden).map(([n, b]) => `${n}:${b.err.textContent}`);
  assert.deepEqual(shown, ['firstName:ERR first', 'lastName:ERR last', 'email:ERR email', 'phone:ERR phone', 'arrival:ERR past', 'departure:ERR departure', 'guests:ERR guests', 'message:ERR message']);
  assert.equal(El.focused, p.form.elements.firstName);
  assert.equal(p.form.elements.email.value, 'jo@', 'nothing is lost');
  assert.equal(p.form.elements.email.getAttribute('aria-invalid'), 'true');
  assert.equal(posts(p).length, 0);
  p.form.elements.firstName.value = 'Jo';
  p.form.fire('input', { target: p.form.elements.firstName });
  assert.equal(p.boxes.firstName.err.hidden, true, 'a field is cleared as it is corrected');
  assert.equal(p.form.elements.firstName.getAttribute('aria-invalid'), null);
});

test('rule 21: the phone, the departure and the number are optional; today is allowed; 99 people is the limit', async () => {
  const p = page({ search: '?objet=groupe' });
  fill(p, { guests: '99' });
  p.form.elements.arrival.value = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
  await send(p);
  assert.equal(posts(p).length, 1);
  const q = page({ search: '?objet=groupe' });
  fill(q, { guests: '100' });
  await send(q);
  assert.equal(q.boxes.guests.err.hidden, false);
});

test('rules 21, 25: a message goes out with its proof, « Vérification… » then « Envoi… », and the form is replaced by the thanks', async () => {
  const p = page({ search: '?objet=groupe' });
  fill(p, { phone: '06 12 34 56 78', arrival: '2099-01-02', departure: '2099-01-05', guests: '12' });
  const labels = [];
  Object.defineProperty(p.submit, 'textContent', { get() { return this._t || 'Envoyer'; }, set(v) { this._t = v; labels.push(v); } });
  await send(p);
  const [post] = posts(p);
  assert.deepEqual(post.body, {
    subject: 'group', firstName: 'Camille', lastName: 'Martin', email: 'camille@example.com', phone: '06 12 34 56 78', message: 'Bonjour', website: '',
    arrival: '2099-01-02', departure: '2099-01-05', guests: 12, challenge: post.body.challenge, nonce: post.body.nonce,
  });
  assert.equal(post.body.challenge.salt, 'abcd');
  assert.equal(typeof post.body.nonce, 'string', 'the proof was solved with assets/pow.js');
  assert.ok(labels.includes('Envoi…'));
  assert.equal(labels[labels.length - 1], 'Envoyer', 'the button is back once answered');
  assert.equal(p.form.hidden, true);
  assert.equal(p.done.hidden, false);
  assert.equal(p.done.map['[data-gf-done-text]'].textContent, 'Thanks Camille, reply to camille@example.com');
  assert.equal(p.calls.filter((c) => c.route === '/booking-requests/challenge').length >= 2, true, 'a fresh challenge is prepared after every send');
});

test('rule 21: « Une question » sends neither dates nor number, even when typed before changing one\'s mind', async () => {
  const p = page({ search: '?objet=groupe' });
  fill(p, { arrival: '2099-01-02', departure: '2099-01-05', guests: '12' });
  choose(p, 'question');
  await send(p);
  const [post] = posts(p);
  assert.equal(post.body.subject, 'question');
  ['arrival', 'departure', 'guests', 'phone'].forEach((k) => assert.equal(k in post.body, false, k));
});

test('rule 25: « Écrire un autre message » brings back an empty form on « Une question »', async () => {
  const p = page({ search: '?objet=domaine' });
  fill(p);
  await send(p);
  assert.equal(p.done.hidden, false);
  p.again.fire('click');
  assert.equal(p.form.hidden, false);
  assert.equal(p.done.hidden, true);
  assert.equal(p.form.elements.firstName.value, '');
  assert.equal(p.subjects.find((r) => r.checked).value, 'question');
  assert.equal(p.more.getAttribute('data-open'), '0');
});

test('rules 24, 28: a refusal of GuestFlow is shown at the same place, in the page\'s language', async () => {
  const p = page();
  fill(p);
  p.form.elements.email.value = 'a@b.co';
  const refusal = { status: 422, body: { error: { code: 'VALIDATION_FAILED', details: [{ field: 'email', message: 'Server says: check the address' }, { field: 'unknown', message: 'x' }] } } };
  const q = page({ responses: [refusal] });
  fill(q);
  await send(q);
  assert.equal(q.boxes.email.err.textContent, 'Server says: check the address');
  assert.equal(El.focused, q.form.elements.email);
  assert.equal(q.form.hidden, false);
});

test('rule 25: a server or network failure says so with the contact address, the form intact', async () => {
  for (const status of [503, 500, 0]) {
    const p = page({ responses: [{ status, body: { error: { code: 'CONTACT_UNAVAILABLE', message: 'x' } } }] });
    fill(p);
    await send(p);
    assert.equal(p.status.hidden, false, String(status));
    assert.equal(p.status.textContent, 'Failed, write to contact@domaine.test');
    assert.equal(p.form.hidden, false);
    assert.equal(p.form.elements.message.value, 'Bonjour', 'nothing is lost');
    assert.equal(p.submit.disabled, false);
  }
  const bare = page({ email: '', responses: [{ status: 503, body: {} }] });
  fill(bare);
  await send(bare);
  assert.equal(bare.status.textContent, 'Failed');
});

test('rule 29: a too-many answer shows GuestFlow\'s own sentence; an expired proof is retried once with a fresh one', async () => {
  const many = page({ responses: [{ status: 429, body: { error: { code: 'TOO_MANY_REQUESTS', message: 'Plusieurs messages sont déjà arrivés de cette adresse.' } } }] });
  fill(many);
  await send(many);
  assert.equal(many.status.textContent, 'Plusieurs messages sont déjà arrivés de cette adresse.');

  const stale = page({ responses: [{ status: 403, body: { error: { code: 'CHALLENGE_INVALID', details: [{ field: 'challenge', issue: 'expired' }] } } }] });
  fill(stale);
  await send(stale);
  assert.equal(posts(stale).length, 2, 'retried once');
  assert.equal(stale.done.hidden, false);

  const missing = page({ responses: [{ status: 403, body: { error: { code: 'CHALLENGE_INVALID', details: [{ field: 'challenge', issue: 'missing' }] } } }] });
  fill(missing);
  await send(missing);
  assert.equal(posts(missing).length, 1, 'a missing proof is not retried');
});

test('rule 29: the proof is fetched once the form is touched or in view, never at load', () => {
  const p = page();
  assert.equal(p.calls.filter((c) => c.route === '/booking-requests/challenge').length, 0);
  p.root.fire('focusin');
  assert.equal(p.calls.filter((c) => c.route === '/booking-requests/challenge').length, 1);
  p.root.fire('pointerdown');
  assert.equal(p.calls.filter((c) => c.route === '/booking-requests/challenge').length, 1, 'once');
});
