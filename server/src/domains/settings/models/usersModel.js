/**
 * Users model — DB access for the `users` table + the `user_roles` join table (authentication +
 * account management).
 *
 * Exports a default model bound to the production database, plus a `buildModel(db)` factory for
 * tests. Passwords are hashed via utils/passwordHash; this layer never exposes the hash.
 *
 * Safe user shape (returned everywhere):
 *   { id, email, firstName, lastName, companyName, notes, roles: string[], isActive,
 *     mustChangePassword, lastLoginAt, emailChangedAt, isSupport }
 *
 * `emailChangedAt` (added 2026-06-02): ISO timestamp of the last `updateUser` call that mutated
 * the email column. Lets the client surface the "vérifier votre nouvelle adresse" banner until the
 * operator has logged in once with the new address (i.e. `lastLoginAt > emailChangedAt`).
 *
 * Roles are stored in `user_roles(userId, role)` with ON DELETE CASCADE. Every user MUST have at
 * least one role; setRoles + createUser reject empty role arrays.
 *
 * Key invariants:
 *   - email is stored trimmed + lower-cased (UNIQUE index)
 *   - softDelete: isActive = 0 (preserves history)
 *   - hardDelete: only allowed when the user has never logged in (lastLoginAt IS NULL AND
 *     mustChangePassword = 1) — throws HARD_DELETE_NOT_ELIGIBLE otherwise
 *   - findActiveAdminCount + the guards in the controller protect against last-admin removal
 *   - the « Support GuestFlow » account (specs/hosting/hosting-h2-account-security.md rule 21) is told by
 *     `isSupportAccount`, never by its email, and no method of this model changes it: identity, email,
 *     roles, password, active flag. Every write on it throws SUPPORT_ACCOUNT_LOCKED. It is never
 *     listed and never the target of the admin recovery.
 */

const crypto = require('crypto');
const db = require('../../../database');
const { hashPassword, verifyPassword } = require('../utils/passwordHash');
const { DEFAULT_ADMIN_EMAIL, DEFAULT_ADMIN_PASSWORD } = require('../constants/authDefaults');
const { isKnownRole, ADMIN } = require('../constants/roles');

function normalizeEmail(value) {
  return (typeof value === 'string' ? value : '').trim().toLowerCase();
}

const DUMMY_PASSWORD_HASH = hashPassword(crypto.randomBytes(16).toString('hex'));

function buildModel(database) {
  // ----- prepared statements (built once per model instance) -----
  const findByEmailStmt = database.prepare('SELECT * FROM users WHERE email = ?');
  const findByIdStmt = database.prepare('SELECT * FROM users WHERE id = ?');
  // The « Support GuestFlow » account (specs/hosting/hosting-h2-account-security.md rule 14) is never listed.
  const listStmt = database.prepare(`
    SELECT * FROM users WHERE isSupportAccount = 0
    ORDER BY lastName COLLATE NOCASE, firstName COLLATE NOCASE, email COLLATE NOCASE
  `);
  const findSupportStmt = database.prepare('SELECT * FROM users WHERE isSupportAccount = 1 ORDER BY id LIMIT 1');
  const loadRolesStmt = database.prepare('SELECT role FROM user_roles WHERE userId = ? ORDER BY role');
  const deleteRolesStmt = database.prepare('DELETE FROM user_roles WHERE userId = ?');
  const insertRoleStmt = database.prepare('INSERT OR IGNORE INTO user_roles (userId, role) VALUES (?, ?)');
  const updatePasswordStmt = database.prepare(
    "UPDATE users SET passwordHash = ?, mustChangePassword = 0, updatedAt = datetime('now') WHERE id = ?"
  );
  const resetPasswordStmt = database.prepare(
    "UPDATE users SET passwordHash = ?, mustChangePassword = 1, isActive = 1, updatedAt = datetime('now') WHERE id = ?"
  );
  const insertUserStmt = database.prepare(`
    INSERT INTO users (email, passwordHash, firstName, lastName, companyName, notes, mustChangePassword, isActive)
    VALUES (?, ?, ?, ?, ?, ?, 1, 1)
  `);
  const updateUserStmt = database.prepare(`
    UPDATE users SET firstName = ?, lastName = ?, companyName = ?, notes = ?, updatedAt = datetime('now')
    WHERE id = ?
  `);
  // Separate statement for the email so the existing updateUser callers that don't touch
  // the email (the common path — name + company + notes) keep their atomic write. Email
  // change is rarer and carries its own validation + uniqueness handling above the SQL.
  // Also stamps `emailChangedAt` so the client knows the operator hasn't logged in with the new
  // address yet — the persistent verification banner clears once `lastLoginAt > emailChangedAt`.
  const updateEmailStmt = database.prepare(`
    UPDATE users
       SET email = ?, emailChangedAt = datetime('now'), updatedAt = datetime('now')
     WHERE id = ?
  `);
  // Clears the verification banner without changing the email — used by the recovery path
  // (`resetAdminToDefault`) so a freshly-restored seed account doesn't carry the banner from the
  // pre-reset session.
  const clearEmailChangedStmt = database.prepare(
    "UPDATE users SET emailChangedAt = NULL, updatedAt = datetime('now') WHERE id = ?"
  );
  const softDeleteStmt = database.prepare("UPDATE users SET isActive = 0, updatedAt = datetime('now') WHERE id = ?");
  const hardDeleteStmt = database.prepare('DELETE FROM users WHERE id = ?');
  const touchLastLoginStmt = database.prepare("UPDATE users SET lastLoginAt = datetime('now') WHERE id = ?");
  const activeAdminCountStmt = database.prepare(`
    SELECT COUNT(DISTINCT u.id) AS n
    FROM users u
    JOIN user_roles r ON r.userId = u.id
    WHERE u.isActive = 1 AND r.role = ?
  `);

  const tableExists = (name) => Boolean(database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));

  // specs/hosting/hosting-h2-account-security.md rule 63 — a link mailed before the address or the password
  // changed must not work after.
  function voidResetLinks(userId) {
    if (!tableExists('password_reset_tokens')) return;
    database.prepare("UPDATE password_reset_tokens SET usedAt = ? WHERE userId = ? AND usedAt IS NULL").run(new Date().toISOString(), Number(userId));
  }

  // specs/guest-app/pwa-push-notifications.md rule 13 — devices of an account that is no longer an active admin.
  function dropPushDevices(userId) {
    if (!tableExists('push_subscriptions')) return;
    database.prepare('DELETE FROM push_subscriptions WHERE userId = ?').run(Number(userId));
  }

  function loadRoles(userId) {
    return loadRolesStmt.all(Number(userId)).map((r) => r.role);
  }

  function toSafeUser(row) {
    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      firstName: row.firstName || '',
      lastName: row.lastName || '',
      companyName: row.companyName || '',
      notes: row.notes || '',
      roles: loadRoles(row.id),
      isActive: Number(row.isActive) === 1,
      mustChangePassword: Number(row.mustChangePassword) === 1,
      lastLoginAt: row.lastLoginAt || null,
      emailChangedAt: row.emailChangedAt || null,
      isSupport: Number(row.isSupportAccount) === 1,
    };
  }

  // Rule 21: nothing in this model writes the support account.
  function assertNotSupport(row) {
    if (row && Number(row.isSupportAccount) === 1) {
      const err = new Error('SUPPORT_ACCOUNT_LOCKED');
      err.code = 'SUPPORT_ACCOUNT_LOCKED';
      throw err;
    }
  }

  // ----- role management -----
  const setRolesTx = database.transaction((userId, roles) => {
    deleteRolesStmt.run(userId);
    for (const role of roles) {
      insertRoleStmt.run(userId, role);
    }
    if (!roles.includes(ADMIN)) dropPushDevices(userId);
  });

  function setRoles(userId, roles) {
    assertNotSupport(findByIdStmt.get(Number(userId)));
    const cleaned = Array.from(new Set((roles || []).map((r) => String(r || '').trim()).filter(Boolean)));
    if (cleaned.length === 0) {
      const err = new Error('ROLES_REQUIRED');
      err.code = 'ROLES_REQUIRED';
      throw err;
    }
    for (const role of cleaned) {
      if (!isKnownRole(role)) {
        const err = new Error(`UNKNOWN_ROLE:${role}`);
        err.code = 'UNKNOWN_ROLE';
        err.role = role;
        throw err;
      }
    }
    setRolesTx(Number(userId), cleaned);
    return cleaned;
  }

  return {
    toSafeUser,

    findByEmail(email) {
      const row = findByEmailStmt.get(normalizeEmail(email));
      return row ? toSafeUser(row) : null;
    },

    findById(id) {
      const row = findByIdStmt.get(Number(id));
      return row ? toSafeUser(row) : null;
    },

    verifyCredentials(email, password) {
      const row = findByEmailStmt.get(normalizeEmail(email));
      // One scrypt run whatever the account: an unknown, inactive or support account answers in the
      // time of a wrong password (specs/hosting/hosting-h2-account-security.md rule 61).
      const passwordOk = verifyPassword(typeof password === 'string' ? password : '', row ? row.passwordHash : DUMMY_PASSWORD_HASH);
      if (!row || !passwordOk || Number(row.isActive) !== 1 || Number(row.isSupportAccount) === 1) return null;
      return toSafeUser(row);
    },

    // The « Support GuestFlow » account a signed link opens (rule 14), or null.
    findSupportAccount() {
      const row = findSupportStmt.get();
      return row ? toSafeUser(row) : null;
    },

    list() {
      return listStmt.all().map(toSafeUser);
    },

    // Create a user + roles atomically. Throws ROLES_REQUIRED if `roles` is empty/missing, UNKNOWN_ROLE
    // if any role isn't in constants/roles.js, and EMAIL_ALREADY_EXISTS if the email's already taken.
    createUser({ email, password, firstName = '', lastName = '', companyName = '', notes = '', roles }) {
      if (!Array.isArray(roles) || roles.length === 0) {
        const err = new Error('ROLES_REQUIRED');
        err.code = 'ROLES_REQUIRED';
        throw err;
      }
      const normalizedEmail = normalizeEmail(email);
      const hash = hashPassword(String(password || ''));
      try {
        const tx = database.transaction(() => {
          const result = insertUserStmt.run(
            normalizedEmail,
            hash,
            String(firstName || '').trim(),
            String(lastName || '').trim(),
            String(companyName || '').trim(),
            String(notes || '').trim(),
          );
          const id = Number(result.lastInsertRowid);
          setRoles(id, roles);
          return id;
        });
        const id = tx();
        return toSafeUser(findByIdStmt.get(id));
      } catch (err) {
        if (String(err && err.message || '').includes('UNIQUE') && String(err.message).includes('users.email')) {
          const e = new Error('EMAIL_ALREADY_EXISTS');
          e.code = 'EMAIL_ALREADY_EXISTS';
          throw e;
        }
        throw err;
      }
    },

    // Update identity + roles (atomic when both touched). Email is NOT editable here.
    updateUser(id, { firstName, lastName, companyName, notes, roles, email }) {
      const numericId = Number(id);
      const existing = findByIdStmt.get(numericId);
      if (!existing) return null;
      assertNotSupport(existing);

      // Optional email change — normalize, check it's actually different, then enforce
      // uniqueness BEFORE the write so we don't have to map a SQLite unique-constraint
      // exception back to a meaningful error code. Returns the same `EMAIL_ALREADY_EXISTS`
      // sentinel as `createUser` so the controller can branch on err.code uniformly.
      let normalizedEmail;
      if (email !== undefined && email !== null) {
        normalizedEmail = normalizeEmail(email);
        if (normalizedEmail && normalizedEmail !== existing.email) {
          const conflict = findByEmailStmt.get(normalizedEmail);
          if (conflict && Number(conflict.id) !== numericId) {
            const err = new Error('EMAIL_ALREADY_EXISTS');
            err.code = 'EMAIL_ALREADY_EXISTS';
            throw err;
          }
        }
      }

      const tx = database.transaction(() => {
        updateUserStmt.run(
          firstName === undefined ? existing.firstName : String(firstName || '').trim(),
          lastName === undefined ? existing.lastName : String(lastName || '').trim(),
          companyName === undefined ? existing.companyName : String(companyName || '').trim(),
          notes === undefined ? existing.notes : String(notes || '').trim(),
          numericId,
        );
        if (normalizedEmail && normalizedEmail !== existing.email) {
          updateEmailStmt.run(normalizedEmail, numericId);
          voidResetLinks(numericId);
        }
        if (roles !== undefined) setRoles(numericId, roles);
      });
      tx();
      return toSafeUser(findByIdStmt.get(numericId));
    },

    // True iff at least one user row STILL holds the bootstrap seed email
    // (`admin@guestflow.local`). The Mes informations card flags it in red so the operator
    // gets prompted to set a real address; the bootstrap email is a default placeholder,
    // not something to keep using in prod.
    isDefaultAdminEmailStillUsed() {
      const row = findByEmailStmt.get(DEFAULT_ADMIN_EMAIL);
      return Boolean(row);
    },

    setRoles,

    updatePassword(id, newPassword) {
      assertNotSupport(findByIdStmt.get(Number(id)));
      database.transaction(() => {
        updatePasswordStmt.run(hashPassword(String(newPassword)), Number(id));
        voidResetLinks(id);
      })();
    },

    // Admin-side reset: hash the new password, force mustChangePassword=1, reactivate. Returns null
    // if the user is missing; otherwise the safe user. The temp password itself never leaves the
    // controller — this method just stores its hash.
    resetUserPassword(id, newPassword) {
      const numericId = Number(id);
      const existing = findByIdStmt.get(numericId);
      if (!existing) return null;
      assertNotSupport(existing);
      const hash = hashPassword(String(newPassword || ''));
      database.transaction(() => {
        resetPasswordStmt.run(hash, numericId);
        voidResetLinks(numericId);
      })();
      return toSafeUser(findByIdStmt.get(numericId));
    },

    softDelete(id) {
      const numericId = Number(id);
      const existing = findByIdStmt.get(numericId);
      if (!existing) return null;
      assertNotSupport(existing);
      database.transaction(() => {
        softDeleteStmt.run(numericId);
        dropPushDevices(numericId);
      })();
      return toSafeUser(findByIdStmt.get(numericId));
    },

    // Hard delete: only allowed when the user has never logged in AND has never changed their
    // (still-mustChangePassword) password. Cascades to user_roles via the FK. Throws otherwise.
    hardDelete(id) {
      const numericId = Number(id);
      const existing = findByIdStmt.get(numericId);
      if (!existing) return null;
      assertNotSupport(existing);
      const eligible = existing.lastLoginAt == null && Number(existing.mustChangePassword) === 1;
      if (!eligible) {
        const err = new Error('HARD_DELETE_NOT_ELIGIBLE');
        err.code = 'HARD_DELETE_NOT_ELIGIBLE';
        throw err;
      }
      // SQLite enforces ON DELETE CASCADE only when foreign_keys is ON. The pragma is enabled in
      // database.js at boot; we set it again here for extra safety on test databases.
      database.pragma('foreign_keys = ON');
      hardDeleteStmt.run(numericId);
      return true;
    },

    // A fingerprint of the stored password hash: it changes with every new password, which is what
    // revokes a trusted device (specs/hosting/hosting-h2-account-security.md rule 7). Never the hash itself.
    credentialStamp(id) {
      const row = findByIdStmt.get(Number(id));
      return row ? require('crypto').createHash('sha256').update(String(row.passwordHash)).digest('hex') : null;
    },

    touchLastLogin(id) {
      touchLastLoginStmt.run(Number(id));
    },

    // Counts active admin users, used by the controller's last-admin guard.
    findActiveAdminCount() {
      return activeAdminCountStmt.get(ADMIN).n;
    },

    // specs/hosting/control-plane-plans-and-access.md rule 13 — the accounts the plan quota counts.
    countActive() {
      return database.prepare('SELECT COUNT(*) AS n FROM users WHERE isActive = 1').get().n;
    },

    // Recovery: restore an admin account to the documented default email + password with a forced
    // change, re-activating it. Used by the `reset-admin` CLI when access is lost.
    //
    // Three cases handled (in priority order):
    //   1. A row already holds `admin@guestflow.local` → reset its password + roles (statu quo).
    //   2. No row holds the seed email BUT at least one admin row exists (typical post-2026-06-02
    //      scenario: the operator changed their email and lost it) → restore the OLDEST admin's
    //      email to `admin@guestflow.local`, reset password + roles, clear `emailChangedAt`. This is
    //      what makes the recovery script actually fix the "I changed my email and forgot it"
    //      lockout instead of silently piling up a second admin row beside an unreachable one.
    //   3. No admin row at all → create the seed from scratch (statu quo).
    resetAdminToDefault() {
      const hash = hashPassword(DEFAULT_ADMIN_PASSWORD);
      const existing = findByEmailStmt.get(DEFAULT_ADMIN_EMAIL);
      // Case 2 fallback target: the oldest admin row (id ASC), if any — never the support account
      // (rule 21), which every instance carries and which a recovery must not turn into a login.
      const findOldestAdminStmt = database.prepare(`
        SELECT u.* FROM users u
        JOIN user_roles r ON r.userId = u.id
        WHERE r.role = ? AND u.isSupportAccount = 0
        ORDER BY u.id ASC
        LIMIT 1
      `);
      const tx = database.transaction(() => {
        if (existing) {
          resetPasswordStmt.run(hash, existing.id);
          clearEmailChangedStmt.run(existing.id);
          voidResetLinks(existing.id);
          setRoles(existing.id, [ADMIN]);
          return;
        }
        const fallbackAdmin = findOldestAdminStmt.get(ADMIN);
        if (fallbackAdmin) {
          // Make sure the seed email isn't held by some non-admin row (unlikely but defensive — the
          // UNIQUE index would reject the rename otherwise).
          const seedHolder = findByEmailStmt.get(DEFAULT_ADMIN_EMAIL);
          if (seedHolder && Number(seedHolder.id) !== Number(fallbackAdmin.id)) {
            throw new Error('SEED_EMAIL_HELD_BY_OTHER_USER');
          }
          updateEmailStmt.run(DEFAULT_ADMIN_EMAIL, fallbackAdmin.id);
          // updateEmailStmt re-stamps emailChangedAt — clear it so the recovered account doesn't
          // surface the verification banner on first login.
          clearEmailChangedStmt.run(fallbackAdmin.id);
          resetPasswordStmt.run(hash, fallbackAdmin.id);
          voidResetLinks(fallbackAdmin.id);
          setRoles(fallbackAdmin.id, [ADMIN]);
          return;
        }
        // Case 3 — bootstrap a brand-new admin from nothing.
        const result = insertUserStmt.run(DEFAULT_ADMIN_EMAIL, hash, '', '', '', '');
        setRoles(Number(result.lastInsertRowid), [ADMIN]);
      });
      tx();
      return DEFAULT_ADMIN_EMAIL;
    },
  };
}

const defaultModel = buildModel(db);
defaultModel.buildModel = buildModel;

module.exports = defaultModel;
