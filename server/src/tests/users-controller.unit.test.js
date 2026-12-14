const test = require('node:test');
const assert = require('node:assert/strict');

const { buildController } = require('../domains/settings/controllers/usersController');

// Pure-controller tests with hand-rolled fakes for usersModel + settingsModel + emailService +
// passwordGenerator. We verify the orchestration rules from specs/hosting/admin-account-management.md:
//   - create / reset send the email BEFORE persisting; on email failure NOTHING is persisted
//   - SMTP-not-configured + public-url-not-configured short-circuit with 400
//   - the temporary password is never returned in the response
//   - self-action + last-admin + hard-delete-eligibility guards
//   - input validation (required fields, known roles, email format)

function makeFakeUsersModel({ initialUsers = [], adminCount = 1 } = {}) {
  const calls = [];
  const users = new Map(initialUsers.map((u) => [u.id, { ...u }]));
  let nextId = (initialUsers.reduce((m, u) => Math.max(m, u.id), 0) || 0) + 1;
  return {
    calls,
    list() { return [...users.values()]; },
    findById(id) { return users.get(Number(id)) || null; },
    createUser(payload) {
      calls.push({ fn: 'createUser', payload });
      const user = {
        id: nextId++,
        email: payload.email,
        firstName: payload.firstName,
        lastName: payload.lastName,
        companyName: payload.companyName,
        notes: payload.notes,
        roles: [...payload.roles],
        isActive: true,
        mustChangePassword: true,
        lastLoginAt: null,
      };
      users.set(user.id, user);
      return user;
    },
    updateUser(id, payload) {
      calls.push({ fn: 'updateUser', id, payload });
      const existing = users.get(Number(id));
      if (!existing) return null;
      // Uniqueness simulation: if the payload carries an email that matches another user's,
      // throw the same sentinel the real model throws so the controller branches via
      // `err.code === 'EMAIL_ALREADY_EXISTS'`.
      if (payload.email && payload.email !== existing.email) {
        for (const [uid, u] of users) {
          if (Number(uid) !== Number(id) && u.email === payload.email) {
            const err = new Error('EMAIL_ALREADY_EXISTS');
            err.code = 'EMAIL_ALREADY_EXISTS';
            throw err;
          }
        }
      }
      const updated = { ...existing, ...payload };
      if (Array.isArray(payload.roles)) updated.roles = [...payload.roles];
      users.set(Number(id), updated);
      return updated;
    },
    isDefaultAdminEmailStillUsed() {
      for (const u of users.values()) {
        if (String(u.email || '').toLowerCase() === 'admin@guestflow.local') return true;
      }
      return false;
    },
    resetUserPassword(id, password) {
      calls.push({ fn: 'resetUserPassword', id, password });
      const u = users.get(Number(id));
      if (!u) return null;
      u.mustChangePassword = true;
      return u;
    },
    softDelete(id) {
      calls.push({ fn: 'softDelete', id });
      const u = users.get(Number(id));
      if (u) u.isActive = false;
      return u || null;
    },
    hardDelete(id) {
      calls.push({ fn: 'hardDelete', id });
      const u = users.get(Number(id));
      if (!u) return null;
      const eligible = u.lastLoginAt == null && u.mustChangePassword;
      if (!eligible) {
        const err = new Error('HARD_DELETE_NOT_ELIGIBLE');
        err.code = 'HARD_DELETE_NOT_ELIGIBLE';
        throw err;
      }
      users.delete(Number(id));
      return true;
    },
    findActiveAdminCount() { return adminCount; },
  };
}

function makeFakeSettingsModel({ smtpConfigured = true, publicUrl = 'https://example.com' } = {}) {
  return {
    smtpConfigured: () => smtpConfigured,
    publicUrl: () => publicUrl,
    decryptedSmtpSettings: () => ({ host: 'smtp.example.com', port: 587, secure: false, user: '', password: '', fromEmail: 'a@b.c', fromName: 'GF' }),
  };
}

function makeFakeEmailService({ failWith = null } = {}) {
  const sent = [];
  return {
    sent,
    isConfigured: true,
    async send(payload) {
      sent.push(payload);
      if (failWith) throw failWith;
      return { messageId: 'fake' };
    },
  };
}

function fakeRes() {
  return {
    statusCode: 200,
    body: null,
    headers: {},
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
    end() { return this; },
  };
}

// Captures every argument the controller passes to the templates, so a test can assert that
// `fromName` flows from settingsModel → controller → template (the signature change Adrien asked
// for: emails now sign with the SMTP sender name + the auto-generated notice).
const templateCalls = { welcome: [], reset: [] };
const fakeEmailTemplates = {
  welcomeEmailBody: (args) => { templateCalls.welcome.push(args); return { subject: 'welcome', text: `${args.email}|${args.temporaryPassword}|${args.fromName}` }; },
  passwordResetEmailBody: (args) => { templateCalls.reset.push(args); return { subject: 'reset', text: `${args.email}|${args.temporaryPassword}|${args.fromName}` }; },
};
const fakePasswordGenerator = () => 'FakeTemp1234';

function buildSubject({ usersModel, settingsModel, emailService = makeFakeEmailService(), passwordGenerator = fakePasswordGenerator } = {}) {
  return buildController({
    usersModel,
    settingsModel,
    emailService,
    emailTemplates: fakeEmailTemplates,
    passwordGenerator,
    // Every plugin live: the roles a plugin brings are covered by plugin-role-refusal.unit.test.js.
    isPluginLive: () => true,
    // The password / code check of an email change is covered by hosting-h2-self-email-change.unit.test.js.
    twoFactor: { reauthenticateForChange() {} },
  });
}

// ----- create -----

test('create: sends the email then persists the user; response carries the safe user, no temp password', async () => {
  templateCalls.welcome = [];
  const usersModel = makeFakeUsersModel();
  const emailService = makeFakeEmailService();
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel(), emailService });

  const req = {
    body: { firstName: 'Marie', lastName: 'Dupont', email: 'marie@example.org', roles: ['accountant'] },
    user: { id: 1, roles: ['admin'] },
  };
  const res = fakeRes();
  await c.create(req, res);

  assert.equal(res.statusCode, 201);
  assert.ok(res.body.user);
  assert.equal(res.body.user.email, 'marie@example.org');
  assert.equal(res.body.temporaryPassword, undefined, 'temp password must never leak in the response');

  // Email was sent before the model write (the only persisted call is createUser).
  assert.equal(emailService.sent.length, 1);
  assert.equal(emailService.sent[0].to, 'marie@example.org');
  assert.deepEqual(usersModel.calls.map((c) => c.fn), ['createUser']);
  assert.equal(usersModel.calls[0].payload.password, 'FakeTemp1234');

  // fromName flows from settingsModel.decryptedSmtpSettings() to the welcome template so the
  // email signs with the configured sender name (Adrien feedback 2026-05-30).
  assert.equal(templateCalls.welcome.length, 1);
  assert.equal(templateCalls.welcome[0].fromName, 'GF');
});

test('resetPassword: passes fromName to the reset template (signature consistency)', async () => {
  templateCalls.reset = [];
  const usersModel = makeFakeUsersModel({ initialUsers: [{ id: 7, firstName: 'A', lastName: 'B', email: 'a@b.c', companyName: '', notes: '', roles: ['accountant'], isActive: true, mustChangePassword: false, lastLoginAt: '2026-05-30' }] });
  const emailService = makeFakeEmailService();
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel(), emailService });
  const req = { params: { id: 7 }, body: {}, user: { id: 1, roles: ['admin'] } };
  const res = fakeRes();
  await c.resetPassword(req, res);

  assert.equal(res.statusCode, 204);
  assert.equal(templateCalls.reset.length, 1);
  assert.equal(templateCalls.reset[0].fromName, 'GF');
});

test('create: email send failure → 502 EMAIL_SEND_FAILED, model NEVER called, NO transport detail leaked', async () => {
  const usersModel = makeFakeUsersModel();
  const emailService = makeFakeEmailService({ failWith: new Error('5.7.8 auth failed') });
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel(), emailService });
  const req = { body: { firstName: 'A', lastName: 'B', email: 'x@y.z', roles: ['accountant'] }, user: { id: 1 } };
  const res = fakeRes();
  await c.create(req, res);
  assert.equal(res.statusCode, 502);
  assert.equal(res.body.error, 'EMAIL_SEND_FAILED');
  // 2026-06-01 security audit (M3): the raw transport error message — which may include
  // SMTP server hostnames, library versions, credentials hints (`5.7.8 auth failed`) —
  // must NOT be echoed back to the API client. Only the stable error code goes out;
  // the full error is logged server-side via console.error for diagnosis.
  assert.equal(res.body.detail, undefined, 'no detail field with raw transport message');
  assert.ok(!/auth failed/.test(JSON.stringify(res.body)), 'no fragment of transport message leaks');
  assert.equal(usersModel.calls.length, 0, 'no user persisted');
});

test('create: 400 SMTP_NOT_CONFIGURED when SMTP is unset (no email attempted)', async () => {
  const usersModel = makeFakeUsersModel();
  const emailService = makeFakeEmailService();
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel({ smtpConfigured: false }), emailService });
  const req = { body: { firstName: 'A', lastName: 'B', email: 'x@y.z', roles: ['accountant'] }, user: { id: 1 } };
  const res = fakeRes();
  await c.create(req, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, 'SMTP_NOT_CONFIGURED');
  assert.equal(emailService.sent.length, 0);
  assert.equal(usersModel.calls.length, 0);
});

test('create: 400 PUBLIC_URL_NOT_CONFIGURED when publicUrl is empty', async () => {
  const c = buildSubject({
    usersModel: makeFakeUsersModel(),
    settingsModel: makeFakeSettingsModel({ publicUrl: '' }),
  });
  const req = { body: { firstName: 'A', lastName: 'B', email: 'x@y.z', roles: ['accountant'] }, user: { id: 1 } };
  const res = fakeRes();
  await c.create(req, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, 'PUBLIC_URL_NOT_CONFIGURED');
});

test('create: 400 on missing firstName / lastName / invalid email / empty roles / unknown role', async () => {
  const c = buildSubject({ usersModel: makeFakeUsersModel(), settingsModel: makeFakeSettingsModel() });
  for (const body of [
    { firstName: '', lastName: 'B', email: 'x@y.z', roles: ['accountant'] },
    { firstName: 'A', lastName: '', email: 'x@y.z', roles: ['accountant'] },
    { firstName: 'A', lastName: 'B', email: 'not-an-email', roles: ['accountant'] },
    { firstName: 'A', lastName: 'B', email: 'x@y.z', roles: [] },
    { firstName: 'A', lastName: 'B', email: 'x@y.z', roles: ['superuser'] },
  ]) {
    const res = fakeRes();
    await c.create({ body, user: { id: 1 } }, res);
    assert.equal(res.statusCode, 400, JSON.stringify(body));
  }
});

test('create: duplicate email surfaced as 409 EMAIL_ALREADY_EXISTS', async () => {
  const usersModel = makeFakeUsersModel();
  // Replace createUser with a thrower simulating the model's UNIQUE wrapping.
  usersModel.createUser = () => { const e = new Error('EMAIL_ALREADY_EXISTS'); e.code = 'EMAIL_ALREADY_EXISTS'; throw e; };
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel() });
  const req = { body: { firstName: 'A', lastName: 'B', email: 'dup@x.y', roles: ['accountant'] }, user: { id: 1 } };
  const res = fakeRes();
  await c.create(req, res);
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.error, 'EMAIL_ALREADY_EXISTS');
});

// ----- update -----

test('update: rewrites identity + roles; passes through to model', async () => {
  const usersModel = makeFakeUsersModel({ initialUsers: [{ id: 7, firstName: 'X', lastName: 'Y', email: 'x@y.z', companyName: '', notes: '', roles: ['accountant'], isActive: true, mustChangePassword: false, lastLoginAt: null }] });
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel() });
  const req = { params: { id: 7 }, body: { firstName: 'Marie', roles: ['accountant'] }, user: { id: 1, roles: ['admin'] } };
  const res = fakeRes();
  c.update(req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.user.firstName, 'Marie');
});

test('update: self trying to remove their own admin role → 403 SELF_ACTION_FORBIDDEN', () => {
  const usersModel = makeFakeUsersModel({ initialUsers: [{ id: 1, firstName: 'A', lastName: 'B', email: 'a@b.c', companyName: '', notes: '', roles: ['admin', 'accountant'], isActive: true, mustChangePassword: false, lastLoginAt: '2026-05-30' }], adminCount: 2 });
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel() });
  const req = { params: { id: 1 }, body: { roles: ['accountant'] }, user: { id: 1, roles: ['admin'] } };
  const res = fakeRes();
  c.update(req, res);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.error, 'SELF_ACTION_FORBIDDEN');
});

test('update: stripping admin from another user → 400 LAST_ADMIN when count would drop to 0', () => {
  const usersModel = makeFakeUsersModel({
    initialUsers: [{ id: 7, firstName: 'A', lastName: 'B', email: 'a@b.c', companyName: '', notes: '', roles: ['admin'], isActive: true, mustChangePassword: false, lastLoginAt: '2026-05-30' }],
    adminCount: 1,
  });
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel() });
  const req = { params: { id: 7 }, body: { roles: ['accountant'] }, user: { id: 1, roles: ['admin'] } };
  const res = fakeRes();
  c.update(req, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, 'LAST_ADMIN');
});

// ----- resetPassword -----

test('resetPassword: sends email then persists the new password (model called only on success)', async () => {
  const usersModel = makeFakeUsersModel({ initialUsers: [{ id: 7, firstName: 'A', lastName: 'B', email: 'a@b.c', companyName: '', notes: '', roles: ['accountant'], isActive: true, mustChangePassword: false, lastLoginAt: '2026-05-30' }] });
  const emailService = makeFakeEmailService();
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel(), emailService });
  const req = { params: { id: 7 }, body: {}, user: { id: 1, roles: ['admin'] } };
  const res = fakeRes();
  await c.resetPassword(req, res);
  assert.equal(res.statusCode, 204);
  assert.equal(emailService.sent.length, 1);
  assert.deepEqual(usersModel.calls.map((c) => c.fn), ['resetUserPassword']);
});

test('resetPassword: email failure → 502, password NOT changed', async () => {
  const usersModel = makeFakeUsersModel({ initialUsers: [{ id: 7, firstName: 'A', lastName: 'B', email: 'a@b.c', companyName: '', notes: '', roles: ['accountant'], isActive: true, mustChangePassword: false, lastLoginAt: '2026-05-30' }] });
  const emailService = makeFakeEmailService({ failWith: new Error('Connection refused') });
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel(), emailService });
  const req = { params: { id: 7 }, body: {}, user: { id: 1, roles: ['admin'] } };
  const res = fakeRes();
  await c.resetPassword(req, res);
  assert.equal(res.statusCode, 502);
  assert.equal(res.body.error, 'EMAIL_SEND_FAILED');
  assert.equal(usersModel.calls.length, 0, 'password preserved');
});

test('resetPassword: self → 403 SELF_ACTION_FORBIDDEN', async () => {
  const usersModel = makeFakeUsersModel({ initialUsers: [{ id: 1, firstName: 'A', lastName: 'B', email: 'a@b.c', companyName: '', notes: '', roles: ['admin'], isActive: true, mustChangePassword: false, lastLoginAt: '2026-05-30' }] });
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel() });
  const req = { params: { id: 1 }, body: {}, user: { id: 1, roles: ['admin'] } };
  const res = fakeRes();
  await c.resetPassword(req, res);
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.error, 'SELF_ACTION_FORBIDDEN');
});

// ----- softDelete / hardDelete -----

test('softDelete: self → 403; happy path → 204 and isActive flipped via model', () => {
  const usersModel = makeFakeUsersModel({
    initialUsers: [
      { id: 1, firstName: 'A', lastName: 'B', email: 'a@b.c', companyName: '', notes: '', roles: ['admin'], isActive: true, mustChangePassword: false, lastLoginAt: '2026-05-30' },
      { id: 2, firstName: 'C', lastName: 'D', email: 'c@d.e', companyName: '', notes: '', roles: ['accountant'], isActive: true, mustChangePassword: false, lastLoginAt: null },
    ],
    adminCount: 1,
  });
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel() });

  const selfRes = fakeRes();
  c.softDelete({ params: { id: 1 }, user: { id: 1, roles: ['admin'] } }, selfRes);
  assert.equal(selfRes.statusCode, 403);

  const otherRes = fakeRes();
  c.softDelete({ params: { id: 2 }, user: { id: 1, roles: ['admin'] } }, otherRes);
  assert.equal(otherRes.statusCode, 204);
});

test('softDelete: deactivating the last active admin → 400 LAST_ADMIN', () => {
  const usersModel = makeFakeUsersModel({
    initialUsers: [
      { id: 1, firstName: 'A', lastName: 'B', email: 'a@b.c', companyName: '', notes: '', roles: ['admin'], isActive: true, mustChangePassword: false, lastLoginAt: '2026-05-30' },
      { id: 2, firstName: 'C', lastName: 'D', email: 'c@d.e', companyName: '', notes: '', roles: ['admin'], isActive: true, mustChangePassword: false, lastLoginAt: '2026-05-30' },
    ],
    adminCount: 1,
  });
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel() });
  const res = fakeRes();
  // Caller is user 2; attempting to deactivate user 1 who is the only counted active admin.
  c.softDelete({ params: { id: 1 }, user: { id: 2, roles: ['admin'] } }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, 'LAST_ADMIN');
});

test('hardDelete: eligible → 204; ineligible → 400 HARD_DELETE_NOT_ELIGIBLE', () => {
  const usersModel = makeFakeUsersModel({
    initialUsers: [
      { id: 2, firstName: 'New', lastName: 'User', email: 'n@u.c', companyName: '', notes: '', roles: ['accountant'], isActive: true, mustChangePassword: true, lastLoginAt: null },
      { id: 3, firstName: 'Old', lastName: 'User', email: 'o@u.c', companyName: '', notes: '', roles: ['accountant'], isActive: true, mustChangePassword: false, lastLoginAt: '2026-05-30' },
    ],
  });
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel() });

  const eligibleRes = fakeRes();
  c.hardDelete({ params: { id: 2 }, user: { id: 1, roles: ['admin'] } }, eligibleRes);
  assert.equal(eligibleRes.statusCode, 204);

  const ineligibleRes = fakeRes();
  c.hardDelete({ params: { id: 3 }, user: { id: 1, roles: ['admin'] } }, ineligibleRes);
  assert.equal(ineligibleRes.statusCode, 400);
  assert.equal(ineligibleRes.body.error, 'HARD_DELETE_NOT_ELIGIBLE');
});

test('hardDelete: self → 403', () => {
  const usersModel = makeFakeUsersModel({
    initialUsers: [{ id: 1, firstName: 'A', lastName: 'B', email: 'a@b.c', companyName: '', notes: '', roles: ['admin'], isActive: true, mustChangePassword: true, lastLoginAt: null }],
  });
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel() });
  const res = fakeRes();
  c.hardDelete({ params: { id: 1 }, user: { id: 1, roles: ['admin'] } }, res);
  assert.equal(res.statusCode, 403);
});

// ----- getMe -----

test('getMe: returns the safe user from the model (re-fetched)', () => {
  const usersModel = makeFakeUsersModel({ initialUsers: [{ id: 1, firstName: 'A', lastName: 'B', email: 'a@b.c', companyName: '', notes: '', roles: ['admin'], isActive: true, mustChangePassword: false, lastLoginAt: '2026-05-30' }] });
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel() });
  const res = fakeRes();
  c.getMe({ user: { id: 1 } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.user.email, 'a@b.c');
});

// ----- updateSelf -----
// PUT /api/users/me — the self-service profile editor on /account. Every authenticated user
// (admin OR accountant) can update their own identity fields, but NEVER their email or roles
// (handled at the controller level — the model would accept a roles array if passed, so the
// controller MUST omit it for self-updates).

test('updateSelf: updates identity fields on the logged-in user', () => {
  const usersModel = makeFakeUsersModel({
    initialUsers: [{ id: 7, firstName: 'A', lastName: 'B', email: 'a@b.c', companyName: '', notes: '', roles: ['accountant'], isActive: true, mustChangePassword: false, lastLoginAt: '2026-05-30' }],
  });
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel() });
  const res = fakeRes();
  c.updateSelf({
    user: { id: 7, roles: ['accountant'] },
    body: { firstName: 'Marie', lastName: 'Dupont', companyName: 'Solio', notes: 'Comptable principal' },
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.user.firstName, 'Marie');
  assert.equal(res.body.user.lastName, 'Dupont');
  assert.equal(res.body.user.companyName, 'Solio');
  assert.equal(res.body.user.notes, 'Comptable principal');
  assert.equal(res.body.user.email, 'a@b.c', 'email is not touched');
  // The model was called with the right id + payload — and crucially WITHOUT a roles key.
  assert.equal(usersModel.calls.length, 1);
  assert.equal(usersModel.calls[0].fn, 'updateUser');
  assert.equal(usersModel.calls[0].id, 7);
  assert.equal(Object.prototype.hasOwnProperty.call(usersModel.calls[0].payload, 'roles'), false,
    'roles must NEVER be forwarded — self privilege escalation guard');
});

test('updateSelf: a roles field in the body is IGNORED — user cannot grant themselves admin', () => {
  const usersModel = makeFakeUsersModel({
    initialUsers: [{ id: 7, firstName: 'A', lastName: 'B', email: 'a@b.c', companyName: '', notes: '', roles: ['accountant'], isActive: true, mustChangePassword: false, lastLoginAt: '2026-05-30' }],
  });
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel() });
  const res = fakeRes();
  c.updateSelf({
    user: { id: 7, roles: ['accountant'] },
    body: { firstName: 'X', lastName: 'Y', roles: ['admin', 'accountant'] }, // attacker tries to add admin
  }, res);

  assert.equal(res.statusCode, 200);
  // Model call did not include roles → preserves the existing ones.
  assert.equal(Object.prototype.hasOwnProperty.call(usersModel.calls[0].payload, 'roles'), false);
  // And the response carries the unchanged accountant role.
  assert.deepEqual(res.body.user.roles, ['accountant']);
});

test('updateSelf: refreshes req.session.user so the next /me + middleware reads see the new values', () => {
  // Regression 2026-06-02: pre-fix, `/api/users/me` PUT updated the DB but left
  // `req.session.user` carrying the OLD values. The next `/auth/me` GET returned the stale
  // session snapshot (sessions are persisted across requests in the SQLite store), so the
  // /account form stayed pre-filled with the pre-edit values until the next /me + DB
  // re-read in authController.me catches up. Refreshing the session inline avoids a
  // window where the sidebar greeting, dialogs, etc. still show the stale name.
  const usersModel = makeFakeUsersModel({
    initialUsers: [{ id: 7, firstName: 'A', lastName: 'B', email: 'a@b.c', companyName: '', notes: '', roles: ['accountant'], isActive: true, mustChangePassword: false, lastLoginAt: '2026-05-30' }],
  });
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel() });
  const session = { user: { id: 7, firstName: 'A', lastName: 'B', email: 'a@b.c' } };
  const res = fakeRes();
  c.updateSelf({
    user: { id: 7, roles: ['accountant'] },
    body: { firstName: 'Marie', lastName: 'Dupont', companyName: 'Solio', notes: 'Comptable principal' },
    session,
  }, res);

  assert.equal(res.statusCode, 200);
  // Session has been updated with the fresh safe user — same shape the response carries.
  assert.equal(session.user.firstName, 'Marie');
  assert.equal(session.user.lastName, 'Dupont');
  assert.equal(session.user.companyName, 'Solio');
  assert.equal(session.user.notes, 'Comptable principal');
});

test('updateSelf: handler tolerates a missing session (sessionless callers / fail-open default)', () => {
  // Defensive: the session refresh is wrapped in `if (req.session)`. A request that somehow
  // reaches updateSelf without a session (in practice: never, requireAuth would 401 first)
  // should still succeed instead of crashing on `undefined.user = …`.
  const usersModel = makeFakeUsersModel({
    initialUsers: [{ id: 7, firstName: 'A', lastName: 'B', email: 'a@b.c', companyName: '', notes: '', roles: ['accountant'], isActive: true, mustChangePassword: false, lastLoginAt: '2026-05-30' }],
  });
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel() });
  const res = fakeRes();
  assert.doesNotThrow(() => {
    c.updateSelf({
      user: { id: 7, roles: ['accountant'] },
      body: { firstName: 'X', lastName: 'Y' },
      // session intentionally undefined
    }, res);
  });
  assert.equal(res.statusCode, 200);
});

test('updateSelf: email IS editable since 2026-06-02 (replaces the bootstrap admin seed)', () => {
  // The admin@guestflow.local seed is a placeholder; the operator MUST be able to swap it
  // for their real address. This test pins the positive path — submitting a new valid
  // email updates the row and the response carries the new value.
  const usersModel = makeFakeUsersModel({
    initialUsers: [{ id: 1, firstName: 'A', lastName: 'B', email: 'admin@guestflow.local', companyName: '', notes: '', roles: ['admin'], isActive: true, mustChangePassword: false, lastLoginAt: '2026-05-30' }],
  });
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel() });
  const session = { user: { id: 1, email: 'admin@guestflow.local', roles: ['admin'] } };
  const res = fakeRes();
  c.updateSelf({
    user: session.user,
    session,
    body: { firstName: 'A', lastName: 'B', email: 'adrien@adn-dev.fr' },
  }, res);

  assert.equal(res.statusCode, 200);
  // Model was called WITH the email key.
  const call = usersModel.calls.find((c) => c.fn === 'updateUser');
  assert.equal(call.payload.email, 'adrien@adn-dev.fr');
  // Response + session both carry the new value.
  assert.equal(res.body.user.email, 'adrien@adn-dev.fr');
  assert.equal(session.user.email, 'adrien@adn-dev.fr');
});

test('updateSelf: submitting the SAME email is a no-op (no validation re-runs, model gets no email key)', () => {
  // Defensive: the SelfProfileSection always sends the full form payload (including the
  // unchanged email). The controller should skip the format check + uniqueness ping in
  // that case so a legitimate save doesn't suddenly fail because, say, the seed email
  // happens to not pass our regex (it does — but the principle holds).
  const usersModel = makeFakeUsersModel({
    initialUsers: [{ id: 7, firstName: 'A', lastName: 'B', email: 'a@b.c', companyName: '', notes: '', roles: ['accountant'], isActive: true, mustChangePassword: false, lastLoginAt: '2026-05-30' }],
  });
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel() });
  const res = fakeRes();
  c.updateSelf({
    user: { id: 7, email: 'a@b.c', roles: ['accountant'] },
    body: { firstName: 'A', lastName: 'B', email: 'a@b.c' /* same */ },
  }, res);

  assert.equal(res.statusCode, 200);
  const call = usersModel.calls.find((c) => c.fn === 'updateUser');
  assert.equal(Object.prototype.hasOwnProperty.call(call.payload, 'email'), false,
    'no email key passed to the model when the value is unchanged');
});

test('updateSelf: case-insensitive same email is also a no-op', () => {
  // RFC 5321: the local part is case-sensitive in theory but is case-insensitive in
  // every real mail server. The session user's email is lowercased at login time; if the
  // form re-submits with mixed casing, treat it as the same.
  const usersModel = makeFakeUsersModel({
    initialUsers: [{ id: 7, firstName: 'A', lastName: 'B', email: 'a@b.c', companyName: '', notes: '', roles: ['accountant'], isActive: true, mustChangePassword: false, lastLoginAt: '2026-05-30' }],
  });
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel() });
  const res = fakeRes();
  c.updateSelf({
    user: { id: 7, email: 'a@b.c', roles: ['accountant'] },
    body: { firstName: 'A', lastName: 'B', email: 'A@B.C' /* mixed case, semantically same */ },
  }, res);

  assert.equal(res.statusCode, 200);
  const call = usersModel.calls.find((c) => c.fn === 'updateUser');
  assert.equal(Object.prototype.hasOwnProperty.call(call.payload, 'email'), false);
});

test('updateSelf: invalid email format → 400 INVALID_EMAIL', () => {
  const usersModel = makeFakeUsersModel({
    initialUsers: [{ id: 7, firstName: 'A', lastName: 'B', email: 'a@b.c', companyName: '', notes: '', roles: ['accountant'], isActive: true, mustChangePassword: false, lastLoginAt: '2026-05-30' }],
  });
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel() });
  const res = fakeRes();
  c.updateSelf({
    user: { id: 7, email: 'a@b.c', roles: ['accountant'] },
    body: { firstName: 'A', lastName: 'B', email: 'not-an-email' },
  }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, 'INVALID_EMAIL');
  assert.equal(res.body.field, 'email');
});

test('updateSelf: email already used by another user → 409 EMAIL_ALREADY_EXISTS', () => {
  const usersModel = makeFakeUsersModel({
    initialUsers: [
      { id: 7, firstName: 'A', lastName: 'B', email: 'a@b.c', companyName: '', notes: '', roles: ['accountant'], isActive: true, mustChangePassword: false, lastLoginAt: '2026-05-30' },
      { id: 8, firstName: 'X', lastName: 'Y', email: 'taken@example.com', companyName: '', notes: '', roles: ['admin'], isActive: true, mustChangePassword: false, lastLoginAt: null },
    ],
  });
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel() });
  const res = fakeRes();
  c.updateSelf({
    user: { id: 7, email: 'a@b.c', roles: ['accountant'] },
    body: { firstName: 'A', lastName: 'B', email: 'taken@example.com' },
  }, res);
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.error, 'EMAIL_ALREADY_EXISTS');
  assert.equal(res.body.field, 'email');
});

// ----- emailStatus -----

test('emailStatus: returns the current user email + defaultStillUsed=true when the seed is in DB', () => {
  const usersModel = makeFakeUsersModel({
    initialUsers: [{ id: 1, firstName: 'A', lastName: 'B', email: 'admin@guestflow.local', companyName: '', notes: '', roles: ['admin'], isActive: true, mustChangePassword: false, lastLoginAt: null }],
  });
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel() });
  const res = fakeRes();
  c.emailStatus({ user: { id: 1, email: 'admin@guestflow.local' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.myEmail, 'admin@guestflow.local');
  assert.equal(res.body.defaultStillUsed, true);
});

test('emailStatus: defaultStillUsed=false once the seed has been replaced', () => {
  const usersModel = makeFakeUsersModel({
    initialUsers: [{ id: 1, firstName: 'A', lastName: 'B', email: 'adrien@adn-dev.fr', companyName: '', notes: '', roles: ['admin'], isActive: true, mustChangePassword: false, lastLoginAt: null }],
  });
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel() });
  const res = fakeRes();
  c.emailStatus({ user: { id: 1, email: 'adrien@adn-dev.fr' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.myEmail, 'adrien@adn-dev.fr');
  assert.equal(res.body.defaultStillUsed, false);
});

test('emailStatus: no session → 401 UNAUTHENTICATED', () => {
  const c = buildSubject({ usersModel: makeFakeUsersModel(), settingsModel: makeFakeSettingsModel() });
  const res = fakeRes();
  c.emailStatus({}, res);
  assert.equal(res.statusCode, 401);
});

// 2026-06-02 — mustVerifyNewEmail drives the persistent anti-lockout banner. It's true iff the
// admin has changed their email AND hasn't logged in once with the new one yet
// (lastLoginAt <= emailChangedAt). Becomes false on the next login because login updates
// lastLoginAt to a more recent timestamp.

test('emailStatus: mustVerifyNewEmail=true right after an email change (no login since)', () => {
  const usersModel = makeFakeUsersModel({
    initialUsers: [{
      id: 1, firstName: 'A', lastName: 'B', email: 'new@example.org', companyName: '', notes: '',
      roles: ['admin'], isActive: true, mustChangePassword: false,
      lastLoginAt: '2026-06-01 10:00:00',
      emailChangedAt: '2026-06-02 09:00:00', // change happened AFTER last login
    }],
  });
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel() });
  const res = fakeRes();
  c.emailStatus({ user: { id: 1, email: 'new@example.org' } }, res);
  assert.equal(res.body.mustVerifyNewEmail, true);
  assert.equal(res.body.emailChangedAt, '2026-06-02 09:00:00');
});

test('emailStatus: mustVerifyNewEmail=false once the operator has logged in with the new email', () => {
  const usersModel = makeFakeUsersModel({
    initialUsers: [{
      id: 1, firstName: 'A', lastName: 'B', email: 'new@example.org', companyName: '', notes: '',
      roles: ['admin'], isActive: true, mustChangePassword: false,
      lastLoginAt: '2026-06-02 10:00:00',
      emailChangedAt: '2026-06-02 09:00:00', // login happened AFTER change → banner clears
    }],
  });
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel() });
  const res = fakeRes();
  c.emailStatus({ user: { id: 1, email: 'new@example.org' } }, res);
  assert.equal(res.body.mustVerifyNewEmail, false);
});

test('emailStatus: mustVerifyNewEmail=false when emailChangedAt is null (never changed)', () => {
  const usersModel = makeFakeUsersModel({
    initialUsers: [{
      id: 1, firstName: 'A', lastName: 'B', email: 'real@example.org', companyName: '', notes: '',
      roles: ['admin'], isActive: true, mustChangePassword: false,
      lastLoginAt: '2026-06-01 10:00:00', emailChangedAt: null,
    }],
  });
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel() });
  const res = fakeRes();
  c.emailStatus({ user: { id: 1, email: 'real@example.org' } }, res);
  assert.equal(res.body.mustVerifyNewEmail, false);
  assert.equal(res.body.emailChangedAt, null);
});

test('updateSelf: empty firstName / lastName → 400 (same rules as admin create)', () => {
  const usersModel = makeFakeUsersModel({
    initialUsers: [{ id: 7, firstName: 'A', lastName: 'B', email: 'a@b.c', companyName: '', notes: '', roles: ['accountant'], isActive: true, mustChangePassword: false, lastLoginAt: '2026-05-30' }],
  });
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel() });

  const r1 = fakeRes();
  c.updateSelf({ user: { id: 7 }, body: { firstName: '', lastName: 'B' } }, r1);
  assert.equal(r1.statusCode, 400);
  assert.equal(r1.body.error, 'FIRSTNAME_REQUIRED');

  const r2 = fakeRes();
  c.updateSelf({ user: { id: 7 }, body: { firstName: 'A', lastName: '   ' } }, r2);
  assert.equal(r2.statusCode, 400);
  assert.equal(r2.body.error, 'LASTNAME_REQUIRED');

  // Nothing was persisted on either failure.
  assert.equal(usersModel.calls.length, 0);
});

test('updateSelf: 401 when there is no req.user', () => {
  const usersModel = makeFakeUsersModel();
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel() });
  const res = fakeRes();
  c.updateSelf({ body: { firstName: 'X', lastName: 'Y' } }, res);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.error, 'UNAUTHENTICATED');
});

test('updateSelf: 404 when the session user no longer exists in the DB (deleted while logged in)', () => {
  const usersModel = makeFakeUsersModel(); // empty
  const c = buildSubject({ usersModel, settingsModel: makeFakeSettingsModel() });
  const res = fakeRes();
  c.updateSelf({ user: { id: 99 }, body: { firstName: 'X', lastName: 'Y' } }, res);
  assert.equal(res.statusCode, 404);
  assert.equal(res.body.error, 'USER_NOT_FOUND');
});
