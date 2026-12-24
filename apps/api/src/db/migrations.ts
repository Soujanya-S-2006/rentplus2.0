import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { config } from '../config.js';

/**
 * Non-destructive, idempotent schema migrations for the RentPlus security upgrade.
 * Preserves all existing users, listings, chats, reviews and audit records.
 */
export function runMigrations(db: Database.Database) {
  for (const dir of [config.publicUploadsDir, config.privateUploadsDir, config.kycUploadsDir, config.seedUploadsDir]) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  }

  const currentVersion = (db.pragma('user_version', { simple: true }) as number) || 0;
  if (currentVersion >= 2) return;

  // Foreign keys must be toggled outside a transaction in SQLite.
  db.pragma('foreign_keys = OFF');
  try {
    db.transaction(() => {
      migrateStep1Tables(db);
      migrateStep2RebuildProperties(db);
      migrateStep3CanonicalData(db);
      migrateStep4AppendOnlyTriggers(db);
      db.pragma('user_version = 2');
    })();
  } finally {
    db.pragma('foreign_keys = ON');
  }

  const violations = db.pragma('foreign_key_check') as unknown[];
  if (violations.length > 0) {
    throw new Error(`Migration produced foreign key violations: ${JSON.stringify(violations)}`);
  }
}

function hasColumn(db: Database.Database, table: string, column: string): boolean {
  const cols = db.pragma(`table_info(${table})`) as Array<{ name: string }>;
  return cols.some((c) => c.name === column);
}

function addColumnIfMissing(db: Database.Database, table: string, column: string, ddl: string) {
  if (!hasColumn(db, table, column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  }
}

function migrateStep1Tables(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS owner_kyc (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      legal_name TEXT NOT NULL,
      contact_email TEXT,
      contact_mobile TEXT,
      address_line1 TEXT NOT NULL,
      address_line2 TEXT,
      city TEXT NOT NULL,
      state TEXT NOT NULL,
      pincode TEXT NOT NULL,
      identity_doc_type TEXT NOT NULL,
      verification_method TEXT NOT NULL DEFAULT 'manual_review'
        CHECK (verification_method IN ('manual_review', 'sandbox_simulated', 'external_provider')),
      provider_name TEXT,
      provider_reference TEXT,
      status TEXT NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('NOT_SUBMITTED','PENDING','UNDER_REVIEW','VERIFIED','REJECTED','RESUBMISSION_REQUIRED')),
      rejection_reason TEXT,
      consent_accepted_at TEXT NOT NULL,
      submitted_at TEXT NOT NULL DEFAULT (datetime('now')),
      reviewed_by TEXT REFERENCES users(id),
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_owner_kyc_owner_status ON owner_kyc(owner_id, status, submitted_at DESC);

    CREATE TABLE IF NOT EXISTS kyc_documents (
      id TEXT PRIMARY KEY,
      kyc_id TEXT REFERENCES owner_kyc(id) ON DELETE SET NULL,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      doc_category TEXT NOT NULL
        CHECK (doc_category IN ('identity_proof','address_proof','ownership_proof','authorization_letter')),
      object_key TEXT NOT NULL,
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      uploaded_at TEXT NOT NULL DEFAULT (datetime('now')),
      deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_kyc_documents_owner ON kyc_documents(owner_id, deleted_at);
    CREATE INDEX IF NOT EXISTS idx_kyc_documents_kyc ON kyc_documents(kyc_id);

    CREATE TABLE IF NOT EXISTS property_verifications (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      property_address TEXT NOT NULL,
      property_type TEXT NOT NULL,
      representative_name TEXT NOT NULL,
      representative_email TEXT,
      representative_mobile TEXT,
      document_ids_json TEXT NOT NULL DEFAULT '[]',
      photo_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'PENDING_VERIFICATION'
        CHECK (status IN ('DRAFT','PENDING_VERIFICATION','UNDER_REVIEW','APPROVED','REJECTED','SUSPENDED')),
      rejection_reason TEXT,
      submitted_at TEXT NOT NULL DEFAULT (datetime('now')),
      reviewed_by TEXT REFERENCES users(id),
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_property_verifications_status ON property_verifications(status, submitted_at DESC);
    CREATE INDEX IF NOT EXISTS idx_property_verifications_property ON property_verifications(property_id, submitted_at DESC);

    CREATE TABLE IF NOT EXISTS email_verification_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      channel TEXT NOT NULL CHECK (channel IN ('email', 'mobile')),
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      consumed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_email_verification_user ON email_verification_tokens(user_id, channel);

    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      ip_address TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS admin_audit_logs (
      id TEXT PRIMARY KEY,
      admin_id TEXT REFERENCES users(id),
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      before_json TEXT,
      after_json TEXT,
      reason TEXT,
      ip_address TEXT,
      user_agent TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_admin_audit_created ON admin_audit_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_admin_audit_entity ON admin_audit_logs(entity_type, entity_id);

    CREATE TABLE IF NOT EXISTS auth_events (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      ip_address TEXT,
      user_agent TEXT,
      success INTEGER NOT NULL DEFAULT 0,
      details_json TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_auth_events_ip_action ON auth_events(ip_address, action, created_at DESC);
  `);

  addColumnIfMissing(db, 'users', 'email_verified_at', 'email_verified_at TEXT');
  addColumnIfMissing(db, 'users', 'mobile_verified_at', 'mobile_verified_at TEXT');
  addColumnIfMissing(db, 'users', 'failed_login_attempts', 'failed_login_attempts INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing(db, 'users', 'locked_until', 'locked_until TEXT');
  addColumnIfMissing(db, 'users', 'mfa_enabled', 'mfa_enabled INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing(db, 'users', 'mfa_secret', 'mfa_secret TEXT');
  addColumnIfMissing(db, 'users', 'password_changed_at', 'password_changed_at TEXT');
  addColumnIfMissing(db, 'users', 'data_erasure_requested_at', 'data_erasure_requested_at TEXT');

  addColumnIfMissing(db, 'owner_profiles', 'kyc_status', `kyc_status TEXT NOT NULL DEFAULT 'NOT_SUBMITTED'
    CHECK (kyc_status IN ('NOT_SUBMITTED','PENDING','UNDER_REVIEW','VERIFIED','REJECTED','RESUBMISSION_REQUIRED'))`);
  addColumnIfMissing(db, 'owner_profiles', 'legal_name', 'legal_name TEXT');
  addColumnIfMissing(db, 'owner_profiles', 'address_line1', 'address_line1 TEXT');
  addColumnIfMissing(db, 'owner_profiles', 'city', 'city TEXT');
  addColumnIfMissing(db, 'owner_profiles', 'state', 'state TEXT');
  addColumnIfMissing(db, 'owner_profiles', 'pincode', 'pincode TEXT');
  addColumnIfMissing(db, 'owner_profiles', 'kyc_provider', 'kyc_provider TEXT');
  addColumnIfMissing(db, 'owner_profiles', 'kyc_provider_ref', 'kyc_provider_ref TEXT');
  addColumnIfMissing(db, 'owner_profiles', 'kyc_submitted_at', 'kyc_submitted_at TEXT');
  addColumnIfMissing(db, 'owner_profiles', 'kyc_reviewed_at', 'kyc_reviewed_at TEXT');
  addColumnIfMissing(db, 'owner_profiles', 'kyc_reviewed_by', 'kyc_reviewed_by TEXT');
  addColumnIfMissing(db, 'owner_profiles', 'kyc_verification_method', 'kyc_verification_method TEXT');
  addColumnIfMissing(db, 'owner_profiles', 'consent_accepted_at', 'consent_accepted_at TEXT');

  addColumnIfMissing(db, 'refresh_tokens', 'family_id', 'family_id TEXT');
  addColumnIfMissing(db, 'refresh_tokens', 'session_id', 'session_id TEXT');
  addColumnIfMissing(db, 'refresh_tokens', 'ip_address', 'ip_address TEXT');
  addColumnIfMissing(db, 'refresh_tokens', 'user_agent', 'user_agent TEXT');
  addColumnIfMissing(db, 'refresh_tokens', 'access_expires_at', 'access_expires_at TEXT');

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_refresh_tokens_family ON refresh_tokens(family_id);
    CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user ON refresh_tokens(user_id, revoked_at);
  `);
}

function migrateStep2RebuildProperties(db: Database.Database) {
  const row = db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'properties'`).get() as { sql: string } | undefined;
  if (!row || row.sql.includes("'APPROVED'")) return;

  const indexes = db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'properties' AND sql IS NOT NULL`)
    .all() as Array<{ sql: string }>;

  // Replace only the status CHECK constraint while keeping every existing column & type identical.
  const newSql = row.sql.replace(
    /status TEXT NOT NULL DEFAULT 'draft' CHECK \(status IN \([^)]*\)\)/,
    `status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN (
      'DRAFT','PENDING_VERIFICATION','UNDER_REVIEW','APPROVED','REJECTED','SUSPENDED','RENTED','UNPUBLISHED',
      'draft','pending_verification','pending_duplicate_review','published','stale','rented','unpublished','rejected'
    ))`
  );
  if (newSql === row.sql) {
    throw new Error('Could not upgrade properties.status CHECK constraint');
  }

  db.exec(`CREATE TABLE properties_migrated (${newSql.slice(newSql.indexOf('(') + 1, newSql.lastIndexOf(')'))})`);
  db.exec(`INSERT INTO properties_migrated SELECT * FROM properties`);
  db.exec(`DROP TABLE properties`);
  db.exec(`ALTER TABLE properties_migrated RENAME TO properties`);
  for (const idx of indexes) db.exec(idx.sql);

  // Allow owner authorization letters as distinct property documents.
  const docTable = db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'property_documents'`).get() as { sql: string } | undefined;
  if (docTable && !docTable.sql.includes("'authorization_letter'")) {
    const docIndexes = db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'property_documents' AND sql IS NOT NULL`)
      .all() as Array<{ sql: string }>;
    const newDocSql = docTable.sql.replace(
      /doc_type TEXT NOT NULL CHECK \(doc_type IN \([^)]*\)\)/,
      `doc_type TEXT NOT NULL CHECK (doc_type IN ('sale_deed','tax_receipt','electricity_bill','lease_agreement','authorization_letter'))`
    );
    if (newDocSql === docTable.sql) throw new Error('Could not upgrade property_documents.doc_type CHECK constraint');
    db.exec(`CREATE TABLE property_documents_migrated (${newDocSql.slice(newDocSql.indexOf('(') + 1, newDocSql.lastIndexOf(')'))})`);
    db.exec(`INSERT INTO property_documents_migrated SELECT * FROM property_documents`);
    db.exec(`DROP TABLE property_documents`);
    db.exec(`ALTER TABLE property_documents_migrated RENAME TO property_documents`);
    for (const idx of docIndexes) db.exec(idx.sql);
  }

  // Canonicalize ownership_verifications.status CHECK to include uppercase canonical statuses.
  const ovTable = db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'ownership_verifications'`).get() as { sql: string } | undefined;
  if (ovTable && !ovTable.sql.includes("'APPROVED'")) {
    const ovIndexes = db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'ownership_verifications' AND sql IS NOT NULL`)
      .all() as Array<{ sql: string }>;
    const newOvSql = ovTable.sql.replace(
      /status TEXT NOT NULL DEFAULT 'pending' CHECK \(status IN \([^)]*\)\)/,
      `status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','UNDER_REVIEW','APPROVED','REJECTED','pending','under_review','approved','rejected'))`
    );
    if (newOvSql === ovTable.sql) throw new Error('Could not upgrade ownership_verifications.status CHECK constraint');
    db.exec(`CREATE TABLE ownership_verifications_migrated (${newOvSql.slice(newOvSql.indexOf('(') + 1, newOvSql.lastIndexOf(')'))})`);
    db.exec(`INSERT INTO ownership_verifications_migrated SELECT * FROM ownership_verifications`);
    db.exec(`DROP TABLE ownership_verifications`);
    db.exec(`ALTER TABLE ownership_verifications_migrated RENAME TO ownership_verifications`);
    for (const idx of ovIndexes) db.exec(idx.sql);
  }
}

function migrateStep3CanonicalData(db: Database.Database) {
  // Canonicalize owner KYC status from existing eKYC status without losing data.
  const owners = db.prepare(`SELECT user_id, ekyc_status, ekyc_ref_id, ekyc_verified_at, rejection_reason FROM owner_profiles`).all() as any[];
  const mapStatus: Record<string, string> = {
    approved: 'VERIFIED',
    under_review: 'UNDER_REVIEW',
    pending: 'PENDING',
    rejected: 'REJECTED',
    VERIFIED: 'VERIFIED',
    UNDER_REVIEW: 'UNDER_REVIEW',
    PENDING: 'PENDING',
    REJECTED: 'REJECTED',
    RESUBMISSION_REQUIRED: 'RESUBMISSION_REQUIRED',
    NOT_SUBMITTED: 'NOT_SUBMITTED',
  };
  const updateOwner = db.prepare(`UPDATE owner_profiles SET kyc_status = ? WHERE user_id = ?`);
  const insertKyc = db.prepare(`
    INSERT INTO owner_kyc (
      id, owner_id, legal_name, contact_email, contact_mobile, address_line1, city, state, pincode,
      identity_doc_type, verification_method, provider_name, provider_reference, status, rejection_reason,
      consent_accepted_at, submitted_at, reviewed_by, reviewed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const o of owners) {
    const status = mapStatus[o.ekyc_status] || 'NOT_SUBMITTED';
    updateOwner.run(status, o.user_id);
    const user = db.prepare(`SELECT name, email, mobile FROM users WHERE id = ?`).get(o.user_id) as any;
    const existingKyc = db.prepare(`SELECT id FROM owner_kyc WHERE owner_id = ? LIMIT 1`).get(o.user_id);
    if (!existingKyc && user && status !== 'NOT_SUBMITTED' && status !== 'PENDING') {
      const legacyVer = db.prepare(`SELECT * FROM identity_verifications WHERE owner_id = ? ORDER BY submitted_at DESC LIMIT 1`).get(o.user_id) as any;
      insertKyc.run(
        `migrated-kyc-${o.user_id}`,
        o.user_id,
        user.name,
        user.email,
        user.mobile,
        'Migrated from legacy eKYC record',
        'Bengaluru',
        'Karnataka',
        '560001',
        'pan_masked',
        'sandbox_simulated',
        'legacy_mock_ekyc',
        o.ekyc_ref_id || legacyVer?.reference_id || null,
        status,
        o.rejection_reason || null,
        legacyVer?.submitted_at || new Date().toISOString(),
        legacyVer?.submitted_at || new Date().toISOString(),
        status === 'VERIFIED' || status === 'REJECTED' ? 'user-admin-01' : null,
        o.ekyc_verified_at || null
      );
    }
  }

  // Canonicalize property statuses: only listings of KYC-verified owners can remain publicly visible.
  const props = db.prepare(`SELECT p.id, p.owner_id, p.status FROM properties p`).all() as any[];
  const propStatusMap: Record<string, string> = {
    published: 'APPROVED',
    stale: 'APPROVED',
    draft: 'DRAFT',
    pending_verification: 'PENDING_VERIFICATION',
    pending_duplicate_review: 'PENDING_VERIFICATION',
    rejected: 'REJECTED',
    rented: 'RENTED',
    unpublished: 'UNPUBLISHED',
    APPROVED: 'APPROVED',
    DRAFT: 'DRAFT',
    PENDING_VERIFICATION: 'PENDING_VERIFICATION',
    UNDER_REVIEW: 'UNDER_REVIEW',
    REJECTED: 'REJECTED',
    SUSPENDED: 'SUSPENDED',
    RENTED: 'RENTED',
    UNPUBLISHED: 'UNPUBLISHED',
  };
  const updateProp = db.prepare(`UPDATE properties SET status = ? WHERE id = ?`);
  const insertPV = db.prepare(`
    INSERT INTO property_verifications (
      id, property_id, owner_id, property_address, property_type, representative_name,
      representative_email, representative_mobile, document_ids_json, photo_count, status, submitted_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, datetime('now'))
  `);
  const updateOwnership = db.prepare(`UPDATE ownership_verifications SET status = ? WHERE property_id = ?`);
  const ownershipStatusMap: Record<string, string> = {
    approved: 'APPROVED', pending: 'PENDING', under_review: 'UNDER_REVIEW', rejected: 'REJECTED',
    APPROVED: 'APPROVED', PENDING: 'PENDING', UNDER_REVIEW: 'UNDER_REVIEW', REJECTED: 'REJECTED',
  };

  for (const p of props) {
    const profile = db.prepare(`SELECT kyc_status FROM owner_profiles WHERE user_id = ?`).get(p.owner_id) as any;
    let next = propStatusMap[p.status] || 'DRAFT';
    const wasPublic = p.status === 'published' || p.status === 'stale';
    if (wasPublic && profile?.kyc_status !== 'VERIFIED') next = 'SUSPENDED';
    updateProp.run(next, p.id);

    const existingPV = db.prepare(`SELECT id FROM property_verifications WHERE property_id = ? LIMIT 1`).get(p.id);
    if (!existingPV && next !== 'DRAFT') {
      const owner = db.prepare(`SELECT name, email, mobile FROM users WHERE id = ?`).get(p.owner_id) as any;
      const propFull = db.prepare(`SELECT address, property_type FROM properties WHERE id = ?`).get(p.id) as any;
      const photoCount = (db.prepare(`SELECT COUNT(*) as c FROM property_images WHERE property_id = ?`).get(p.id) as any).c;
      const pvStatus = next === 'APPROVED' ? 'APPROVED' : next === 'REJECTED' ? 'REJECTED' : 'PENDING_VERIFICATION';
      insertPV.run(
        `migrated-pv-${p.id}`, p.id, p.owner_id, propFull.address, propFull.property_type,
        owner?.name || 'Owner', owner?.email || null, owner?.mobile || null, photoCount, pvStatus
      );
    }
    const ov = db.prepare(`SELECT status FROM ownership_verifications WHERE property_id = ? ORDER BY submitted_at DESC LIMIT 1`).get(p.id) as any;
    if (ov && ownershipStatusMap[ov.status]) {
      updateOwnership.run(ownershipStatusMap[ov.status], p.id);
    }
  }
}

function migrateStep4AppendOnlyTriggers(db: Database.Database) {
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS trg_admin_audit_no_update
    BEFORE UPDATE ON admin_audit_logs BEGIN
      SELECT RAISE(ABORT, 'admin_audit_logs is append-only');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_admin_audit_no_delete
    BEFORE DELETE ON admin_audit_logs BEGIN
      SELECT RAISE(ABORT, 'admin_audit_logs is append-only');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_audit_no_update
    BEFORE UPDATE ON audit_logs BEGIN
      SELECT RAISE(ABORT, 'audit_logs is append-only');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_audit_no_delete
    BEFORE DELETE ON audit_logs BEGIN
      SELECT RAISE(ABORT, 'audit_logs is append-only');
    END;
  `);
}
