// Public demo instance (specs/hosting/public-demo-mode.md §3.A). `GUESTFLOW_DEMO=1` turns a GuestFlow
// process into an internet-facing demo: fictional data, a published password, nothing leaving the
// machine. The outbound guard is the in-process half of rule 3; the machine's firewall is the other.

const fs = require('fs');
const net = require('net');
const path = require('path');

const BLOCKED_CODE = 'DEMO_OUTBOUND_BLOCKED';

// Published on the login page of a demo (rule 20). Only ever created by server/scripts/seed-demo.js.
const DEMO_CREDENTIALS = Object.freeze({ email: 'demo@example.com', password: 'Demo-2026!' });

const isDemo = (env = process.env) => env.GUESTFLOW_DEMO === '1';

// The demo's uploads and generated secrets live beside its database, whatever the environment says: a
// variable inherited from a real instance would publish its files. One visitor also gets a third of the
// usual request allowance, unless the operator chose one (rule 11).
function applyDemoEnv(dbPath, env = process.env) {
  const dir = `${dbPath}.data`;
  env.GUESTFLOW_UPLOADS_DIR = `${dir}/uploads`;
  env.GUESTFLOW_LOCAL_ENV = `${dir}/env.local`;
  env.API_RATELIMIT_MAX = env.API_RATELIMIT_MAX || '1000';
  fs.mkdirSync(env.GUESTFLOW_UPLOADS_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(env.GUESTFLOW_LOCAL_ENV), { recursive: true });
}

function isLoopbackHost(host) {
  if (host == null || host === '') return true;
  const h = String(host).trim().toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '::1' || /^(::ffff:)?127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h);
}

// socket.connect(options[, cb]) | (port[, host][, cb]) | (path[, cb]), plus the `[options, cb]` array
// net.connect passes down. Returns null for a local pipe.
function targetHost(args) {
  let [first] = args;
  if (Array.isArray(first)) [first] = first;
  if (first && typeof first === 'object') return first.path ? null : (first.host || 'localhost');
  if (typeof first === 'string' && !/^\d+$/.test(first)) return null;
  return typeof args[1] === 'string' ? args[1] : 'localhost';
}

let installed = false;

// Every TCP connection of the process (net, tls, http, https, fetch, undici, nodemailer) ends in
// `Socket.prototype.connect`. A refused one fails like a network error, on the socket's `error` event.
function installOutboundGuard({ logger = console } = {}) {
  if (installed) return;
  installed = true;
  const warned = new Set();
  const realConnect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function guardedConnect(...args) {
    const host = targetHost(args);
    if (host === null || isLoopbackHost(host)) return realConnect.apply(this, args);
    if (!warned.has(host)) {
      warned.add(host);
      logger.warn(`[demo] outbound connection to ${host} refused`);
    }
    const err = new Error(`${BLOCKED_CODE}: ${host}`);
    err.code = BLOCKED_CODE;
    this.connecting = true;
    process.nextTick(() => this.destroy(err));
    return this;
  };
}

module.exports = { isDemo, applyDemoEnv, isLoopbackHost, installOutboundGuard, BLOCKED_CODE, DEMO_CREDENTIALS };
