import { v4 as uuidv4 } from 'uuid';
import { getDb } from '../db/database.js';

export interface AuditEntry {
  actorId?: string | null;
  actorRole?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export function writeAuditLog(entry: AuditEntry) {
  const db = getDb();
  db.prepare(`
    INSERT INTO audit_logs (id, actor_id, actor_role, action, entity_type, entity_id, before_json, after_json, ip_address)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    uuidv4(),
    entry.actorId || null,
    entry.actorRole || null,
    entry.action,
    entry.entityType,
    entry.entityId || null,
    entry.before !== undefined ? JSON.stringify(entry.before) : null,
    entry.after !== undefined ? JSON.stringify(entry.after) : null,
    entry.ipAddress || null
  );

  // Dedicated append-only admin audit trail for all privileged actions.
  if (entry.actorRole === 'admin' || entry.action.startsWith('ADMIN_') || entry.action.startsWith('USER_') || entry.action.startsWith('KYC_') || entry.action.startsWith('PROPERTY_VERIFICATION_')) {
    const isAdminActor = Boolean(
      entry.actorId &&
      (db.prepare(`SELECT role FROM users WHERE id = ?`).get(entry.actorId) as { role: string } | undefined)?.role === 'admin'
    );
    if (isAdminActor) {
      db.prepare(`
        INSERT INTO admin_audit_logs (id, admin_id, action, entity_type, entity_id, before_json, after_json, reason, ip_address, user_agent)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        uuidv4(),
        entry.actorId || null,
        entry.action,
        entry.entityType,
        entry.entityId || null,
        entry.before !== undefined ? JSON.stringify(entry.before) : null,
        entry.after !== undefined ? JSON.stringify(entry.after) : null,
        entry.reason || null,
        entry.ipAddress || null,
        entry.userAgent || null
      );
    }
  }
}

export function writeAuthEvent(entry: {
  userId?: string | null;
  action: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  success: boolean;
  details?: unknown;
}) {
  const db = getDb();
  db.prepare(`
    INSERT INTO auth_events (id, user_id, action, ip_address, user_agent, success, details_json)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    uuidv4(),
    entry.userId || null,
    entry.action,
    entry.ipAddress || null,
    entry.userAgent || null,
    entry.success ? 1 : 0,
    entry.details !== undefined ? JSON.stringify(entry.details) : null
  );
}

export function revokeUserSessions(userId: string, reason = 'sessions_revoked') {
  const db = getDb();
  const info = db.prepare(`
    UPDATE refresh_tokens SET revoked_at = datetime('now')
    WHERE user_id = ? AND revoked_at IS NULL
  `).run(userId);
  writeAuthEvent({ userId, action: reason, success: true });
  return info.changes;
}

export function createNotification(
  userId: string,
  title: string,
  body: string,
  type = 'info',
  linkUrl?: string
) {
  const db = getDb();
  db.prepare(`
    INSERT INTO notifications (id, user_id, title, body, type, link_url)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(uuidv4(), userId, title, body, type, linkUrl || null);
}
