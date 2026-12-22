/**
 * The userscript the operator installs in their own browser (specs/platforms/airbnb-contact-userscript.md rules 3–6).
 * A dumb carrier: it reads the host reservation page the operator opened on Airbnb, and the « Gérer la réservation »
 * dialog where the phone sits, and posts both texts to this GuestFlow, which parses them. It parses nothing, so a
 * change of wording at Airbnb is fixed by a GuestFlow release and never by re-installing the script.
 */

// The whole host area: Airbnb moves to a stay without reloading, and a manager injects only on a full load.
const MATCHES = ['https://www.airbnb.fr/hosting/*'];

function buildUserscript({ publicUrl, secret }) {
  const base = String(publicUrl).replace(/\/+$/, '');
  const host = new URL(base).hostname;
  return `// ==UserScript==
// @name         GuestFlow – réservation Airbnb
// @namespace    ${base}
// @version      1
// @description  Envoie la réservation Airbnb ouverte à GuestFlow, qui complète téléphone, langue et ville du client.
${MATCHES.map((m) => `// @match        ${m}`).join('\n')}
// @grant        GM_xmlhttpRequest
// @connect      ${host}
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';
  var ENDPOINT = ${JSON.stringify(`${base}/public/airbnb-intake/page`)};
  var KEY = ${JSON.stringify(secret)};
  var CODE_IN_URL = /\\/hosting\\/(?:stay|reservations\\/details)\\/([A-Z0-9]{10})(?:[/?#]|$)/;

  function toast(message, isError) {
    var el = document.createElement('div');
    el.textContent = message;
    el.setAttribute('role', 'status');
    el.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:360px;padding:12px 16px;'
      + 'border-radius:10px;font:14px/1.4 system-ui,sans-serif;color:#fff;box-shadow:0 4px 16px rgba(0,0,0,.25);cursor:pointer;'
      + 'background:' + (isError ? '#b3261e' : '#2e5339');
    el.onclick = function () { el.remove(); };
    document.body.appendChild(el);
    if (!isError) setTimeout(function () { el.remove(); }, 8000);
  }

  function wait(test, timeoutMs) {
    return new Promise(function (resolve) {
      var started = Date.now();
      (function poll() {
        var value = test();
        if (value || Date.now() - started > timeoutMs) return resolve(value);
        setTimeout(poll, 250);
      })();
    });
  }

  function pageShowsCode(code) {
    var text = document.body.innerText.replace(/[\\u00A0\\u202F]/g, ' ').replace(/[\\u202A-\\u202E\\u2066-\\u2069]/g, '');
    return new RegExp('Code de confirmation\\\\s+' + code).test(text);
  }

  function phoneDialog() {
    return Array.prototype.find.call(document.querySelectorAll('[role="dialog"]'), function (d) {
      return /Numéro de téléphone/.test(d.innerText);
    });
  }

  // The phone is only in the « Gérer la réservation » dialog: open it, read it, close it.
  function readManageDialog() {
    var button = Array.prototype.find.call(document.querySelectorAll('button'), function (b) {
      return b.innerText.trim() === 'Gérer la réservation';
    });
    if (!button) return Promise.resolve('');
    button.click();
    return wait(phoneDialog, 3000).then(function (dialog) {
      var text = dialog ? dialog.innerText : '';
      var escape = { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true };
      (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', escape));
      return text;
    });
  }

  function stillOn(code) {
    var found = location.pathname.match(CODE_IN_URL);
    return Boolean(found) && found[1] === code;
  }

  function send(code, text, manageText, guard) {
    GM_xmlhttpRequest({
      method: 'POST',
      url: ENDPOINT,
      headers: { 'Content-Type': 'application/json', 'X-Airbnb-Intake-Key': KEY },
      data: JSON.stringify({ v: 1, code: code, text: text, manageText: manageText }),
      timeout: 20000,
      onload: function (res) {
        var body = {};
        try { body = JSON.parse(res.responseText); } catch (e) { /* not JSON */ }
        if (res.status === 401) return toast('GuestFlow : script obsolète, le réinstaller depuis GuestFlow', true);
        if (res.status === 404) return toast('GuestFlow : module inactif', true);
        if (res.status === 429) return toast('GuestFlow : trop de demandes, réessayer dans une minute', true);
        var failed = body.status === 'refused' || res.status >= 400;
        // Only an answered page is remembered: a refusal (fiche not imported yet) must be retried on reload.
        if (!failed) { try { sessionStorage.setItem(guard, '1'); } catch (e) { /* storage blocked */ } }
        toast(body.message || 'GuestFlow : réponse inattendue (' + res.status + ')', failed);
      },
      onerror: function () { toast('GuestFlow injoignable', true); },
      ontimeout: function () { toast('GuestFlow injoignable', true); },
    });
  }

  // The page is a single-page app: one run per code, whatever the way the operator got there.
  var running = null;
  function run() {
    var found = location.pathname.match(CODE_IN_URL);
    if (!found || running === found[1]) return;
    var code = found[1];
    var guard = 'guestflow:airbnb:' + code;
    // An answered stay is not read again in this tab session: no dialog opened on every return to it.
    try { if (sessionStorage.getItem(guard)) return; } catch (e) { /* storage blocked: read anyway */ }
    running = code;
    wait(function () { return pageShowsCode(code); }, 10000).then(function (ready) {
      // The operator may have moved to another stay meanwhile: that run reads it, this one gives up.
      if (!ready || !stillOn(code)) return null;
      return readManageDialog().then(function (manageText) {
        if (!stillOn(code)) return null;
        return send(code, document.body.innerText, manageText, guard);
      });
    }).then(function () { running = null; }, function () { running = null; });
  }

  // The sandbox of a userscript manager does not always see the page's own history calls: the address is watched too.
  var seen = location.href;
  setInterval(function () {
    if (location.href !== seen) { seen = location.href; run(); }
  }, 500);
  window.addEventListener('popstate', function () { setTimeout(run, 0); });
  run();
})();
`;
}

module.exports = { buildUserscript, MATCHES };
