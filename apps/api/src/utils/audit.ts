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
  ipAddress?: string | null;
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
