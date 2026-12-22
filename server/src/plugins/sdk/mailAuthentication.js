/**
 * Who really sent a mail, for the intake plugins (specs/platforms/airbnb-mail-intake.md rule 22,
 * specs/platforms/gites-de-france-mail-intake.md rule 20). IMAP `SEARCH FROM` is a substring match over the whole
 * From field, display name included, and says nothing about authenticity; both checks live here:
 *
 *   - `addressMatches` — the header From address equals a configured sender, case-insensitive;
 *   - `verifyDkim` — the `Authentication-Results` header written by the RECEIVING mailbox server reports
 *     `dkim=pass` for a signing domain (`header.d`, or the domain of `header.i`) that belongs to the sender.
 *
 * Only the `Authentication-Results` header written by the mailbox's own server is trusted, found by its
 * `authserv-id` (a provider's known name, or the one the operator sets). Any other — added by the sender
 * or a relay — is attacker-controlled text, and with no name to look for, nothing is trusted.
 */

// Rule 32 (audit r4, external N2) — a genuine Authentication-Results header is a few hundred to a few thousand
// bytes; one over this is never read, and when it is the trusted server's own the mail is not verified.
const MAX_AUTHENTICATION_RESULTS = 4096;

const lower = (v) => String(v || '').trim().toLowerCase();

const toList = (value) => (Array.isArray(value) ? value : String(value || '').split(/[\s,;]+/)).map(lower).filter(Boolean);

// A dotless entry (`com`) would align every signer under that suffix (rule 22): never an accepted domain.
const domainList = (value) => toList(value).filter((d) => d.includes('.'));

const domainOf = (address) => lower(address).split('@').pop();

function addressMatches(envelope, senders) {
  const wanted = toList(senders);
  const from = envelope && Array.isArray(envelope.from) ? envelope.from[0] : null;
  const address = lower(from && from.address);
  return Boolean(address) && wanted.includes(address);
}

// The header block as a list of `[name, value]`, continuation lines unfolded.
function splitHeaders(block) {
  const unfolded = String(block || '').replace(/\r?\n[ \t]+/g, ' ');
  return unfolded.split(/\r?\n/).map((line) => {
    const i = line.indexOf(':');
    return i > 0 ? [lower(line.slice(0, i)), line.slice(i + 1).trim()] : null;
  }).filter(Boolean);
}

/*
 * RFC 8601 tokenizer. `;` separates resinfos and spaces separate their parts only OUTSIDE a quoted string
 * and a comment; a comment `( … )` nests and may hold quoted strings; `\` escapes in both. A quoted value
 * such as `smtp.mailfrom="x;dkim=pass header.d=gdf07.com;y"@attacker.tld` therefore stays one token of the
 * `smtp` resinfo and can never be read as a `dkim` result.
 */
function tokenize(value) {
  const resinfos = [[]];
  let token = '';
  let hasToken = false;
  let quoted = false;
  let depth = 0;
  let inCommentQuote = false;
  const flush = () => { if (hasToken) resinfos[resinfos.length - 1].push(token); token = ''; hasToken = false; };
  const chars = [...String(value || '')];
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    if (depth > 0) {
      if (ch === '\\') i += 1;
      else if (ch === '"') inCommentQuote = !inCommentQuote;
      else if (!inCommentQuote && ch === '(') depth += 1;
      else if (!inCommentQuote && ch === ')') { depth -= 1; if (depth === 0) inCommentQuote = false; }
    } else if (quoted) {
      if (ch === '\\' && i + 1 < chars.length) { i += 1; token += chars[i]; } else if (ch === '"') quoted = false; else token += ch;
    } else if (ch === '"') { quoted = true; hasToken = true; } else if (ch === '(') depth = 1;
    else if (ch === ';') { flush(); resinfos.push([]); } else if (/\s/.test(ch)) flush();
    else { token += ch; hasToken = true; }
  }
  flush();
  return resinfos.filter((r) => r.length);
}

function parseAuthenticationResults(value) {
  const [head = [], ...rest] = tokenize(value);
  const authservId = lower(head[0]);
  const results = rest.map(([first, ...props]) => {
    const [name, result] = String(first).split('=');
    const properties = {};
    for (const prop of props) {
      const i = prop.indexOf('=');
      if (i > 0) properties[lower(prop.slice(0, i))] = prop.slice(i + 1);
    }
    return { method: lower(name), result: lower(result), properties, bare: props.some((prop) => prop.indexOf('=') < 1) };
  });
  return { authservId, results, malformed: results.some((r) => r.bare) };
}

const signingDomain = ({ properties }) => lower(properties['header.d'] || domainOf(properties['header.i'] || ''));

// The server name a provider writes in the Authentication-Results of the mail it receives. Anywhere else
// the operator names it; with neither, nothing is trusted.
function defaultAuthservId(smtpHost) {
  return /^(smtp|imap|smtp-relay)\.(gmail|googlemail)\.com$/i.test(String(smtpHost || '').trim()) ? 'mx.google.com' : '';
}

/**
 * @param {string|Buffer} headerBlock raw headers of the message, at least its Authentication-Results
 * @param {{domains: string[]|string, trustedAuthservId: string}} options `domains`: signing domains
 *   accepted as the sender's own; `trustedAuthservId`: the mailbox server whose header counts — required,
 *   since a header added below the server's, or by the sender, is attacker text
 * @returns {{ok: boolean, reason: string}}
 */
function verifyDkim(headerBlock, { domains, trustedAuthservId = '' } = {}) {
  const accepted = domainList(domains);
  if (accepted.length === 0) return { ok: false, reason: 'no-domain', signers: [] };
  const trusted = lower(trustedAuthservId);
  if (!trusted) return { ok: false, reason: 'no-trusted-authserv-id', signers: [] };
  const present = splitHeaders(Buffer.isBuffer(headerBlock) ? headerBlock.toString('utf8') : headerBlock)
    .filter(([name]) => name === 'authentication-results');
  if (present.length === 0) return { ok: false, reason: 'no-authentication-results', signers: [] };
  // The FIRST header whose authserv-id is the trusted one decides, as it always did: the receiving server writes
  // its own on top, and whatever sits below is the sender's. It is found by a prefix test and a boundary
  // character (so `mx.google.com.x` is not it) before anything is tokenized, and only it is tokenized. If it is
  // over the size cap the verification is refused: falling through to the next header would believe the sender's.
  // An authserv-id preceded by a comment is not found either, and fails closed.
  const mine = present.find(([, value]) => lower(value.slice(0, trusted.length)) === trusted && /^(?:[;\s]|$)/.test(value.slice(trusted.length, trusted.length + 1)));
  if (!mine) return { ok: false, reason: 'untrusted-authserv-id', signers: [] };
  if (mine[1].length > MAX_AUTHENTICATION_RESULTS) return { ok: false, reason: 'oversized-authentication-results', signers: [] };
  const header = parseAuthenticationResults(mine[1]);
  if (header.authservId !== trusted) return { ok: false, reason: 'untrusted-authserv-id', signers: [] };
  // A value without `name=` inside a result is what an unquoted echo of an address leaves behind
  // (`dkim=pass header.d=… x@evil.test`): the whole header is then not believed.
  if (header.malformed) return { ok: false, reason: 'malformed-authentication-results', signers: [] };
  // Only the results written before the first `smtp.*` one count: whatever the server echoes of the
  // envelope (a MAIL FROM it failed to quote) comes after the dkim verdicts.
  const echoAt = header.results.findIndex((r) => Object.keys(r.properties).some((k) => k.startsWith('smtp.')));
  const dkim = (echoAt < 0 ? header.results : header.results.slice(0, echoAt)).filter((r) => r.method === 'dkim');
  if (dkim.length === 0) return { ok: false, reason: 'no-dkim-result', signers: [] };
  const passed = dkim.filter((r) => r.result === 'pass');
  if (passed.length === 0) return { ok: false, reason: 'dkim-not-pass', signers: [] };
  // DMARC relaxed alignment: a subdomain's key is published in the domain's own DNS zone (Airbnb signs as `automated.airbnb.com`).
  const aligned = (d) => accepted.some((a) => d === a || d.endsWith(`.${a}`));
  const signers = [...new Set(passed.map(signingDomain).filter(Boolean))];
  return signers.some(aligned) ? { ok: true, reason: 'dkim-pass', signers } : { ok: false, reason: 'dkim-domain-mismatch', signers };
}

module.exports = { addressMatches, verifyDkim, parseAuthenticationResults, defaultAuthservId, domainOf, toList, domainList };
