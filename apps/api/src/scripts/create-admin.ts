/**
 * Server-side administrator provisioning CLI.
 *
 * Usage:
 *   npm --prefix apps/api run create-admin -- --email admin@example.com --name "Platform Admin" --password 'StrongPass!123'
 *   npm --prefix apps/api run create-admin -- --email admin@rentplus.local --password 'NewStrongPass!123' --reset
 *   (or set ADMIN_EMAIL / ADMIN_NAME / ADMIN_PASSWORD environment variables)
 *
 * There is NO public admin registration endpoint and NO hardcoded admin password.
 */
import { getDb } from '../db/database.js';
import { hashPassword, isPasswordStrong } from '../utils/crypto.js';
import { writeAuditLog, revokeUserSessions } from '../utils/audit.js';
import { v4 as uuidv4 } from 'uuid';

function argValue(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1];
  const eq = process.argv.find((a) => a.startsWith(`${flag}=`));
  return eq ? eq.slice(flag.length + 1) : undefined;
}

async function main() {
  const email = (argValue('--email') || process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const name = (argValue('--name') || process.env.ADMIN_NAME || '').trim();
  const password = argValue('--password') || process.env.ADMIN_PASSWORD || '';
  const reset = process.argv.includes('--reset');

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Provide a valid --email (or ADMIN_EMAIL)');
  }
  if (!isPasswordStrong(password)) {
    throw new Error('Provide --password at least 10 chars with uppercase, lowercase, digit, and symbol (or ADMIN_PASSWORD)');
  }

  const db = getDb();
  const existing = db.prepare(`SELECT id, role FROM users WHERE LOWER(email) = ? AND deleted_at IS NULL`).get(email) as any;
  if (existing) {
    if (!reset || existing.role !== 'admin') {
      throw new Error(`An account already exists for ${email}. Use --reset for an existing admin account only.`);
    }
    const passwordHash = await hashPassword(password);
    db.transaction(() => {
      db.prepare(`UPDATE users SET password_hash = ?, password_changed_at = datetime('now'), failed_login_attempts = 0, locked_until = NULL WHERE id = ?`)
        .run(passwordHash, existing.id);
      revokeUserSessions(existing.id, 'ADMIN_PASSWORD_RESET_CLI');
    })();
    writeAuditLog({
      actorId: existing.id,
      actorRole: 'admin',
      action: 'ADMIN_PASSWORD_RESET_CLI',
      entityType: 'user',
      entityId: existing.id,
      after: { email, role: 'admin' },
    });
    console.log(`Administrator password reset: ${email} (id=${existing.id}); existing sessions revoked.`);
    return;
  }

  if (name.length < 2 || name.length > 80) {
    throw new Error('Provide --name between 2 and 80 characters (or ADMIN_NAME)');
  }
  const id = uuidv4();
  db.prepare(`
    INSERT INTO users (id, role, name, email, password_hash, status, email_verified_at, mobile_verified_at, password_changed_at)
    VALUES (?, 'admin', ?, ?, ?, 'active', datetime('now'), datetime('now'), datetime('now'))
  `).run(id, name, email, await hashPassword(password));

  writeAuditLog({
    actorId: id,
    actorRole: 'admin',
    action: 'ADMIN_PROVISIONED_CLI',
    entityType: 'user',
    entityId: id,
    after: { email, role: 'admin' },
  });
  console.log(`Administrator created: ${email} (id=${id})`);
  console.log('Sign in through POST /api/v1/auth/admin/login. Configure TOTP MFA via /api/v1/auth/admin/mfa/setup + /enable.');
}

main().catch((err) => {
  console.error(`create-admin failed: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
