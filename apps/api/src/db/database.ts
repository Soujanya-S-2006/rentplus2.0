import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { config } from '../config.js';
import { runMigrations } from './migrations.js';

let dbInstance: Database.Database | null = null;

export function getDb(): Database.Database {
  if (dbInstance) return dbInstance;

  const dir = path.dirname(config.sqliteDbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new Database(config.sqliteDbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  initializeSchema(db);
  runMigrations(db);
  dbInstance = db;
  return db;
}

export function initializeSchema(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      role TEXT NOT NULL CHECK (role IN ('owner', 'tenant', 'admin')),
      name TEXT NOT NULL,
      email TEXT UNIQUE,
      mobile TEXT UNIQUE,
      password_hash TEXT,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
      avatar_url TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS owner_profiles (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      ekyc_status TEXT NOT NULL DEFAULT 'pending' CHECK (ekyc_status IN ('pending', 'under_review', 'approved', 'rejected')),
      ekyc_ref_id TEXT,
      ekyc_verified_at TEXT,
      rejection_reason TEXT,
      company_name TEXT,
      bio TEXT,
      response_rate INTEGER DEFAULT 95
    );

    CREATE TABLE IF NOT EXISTS tenant_profiles (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      occupation TEXT,
      preferred_city TEXT DEFAULT 'Bengaluru',
      preferred_budget_max INTEGER,
      preferred_type TEXT
    );

    CREATE TABLE IF NOT EXISTS consents (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      consent_type TEXT NOT NULL,
      policy_version TEXT NOT NULL DEFAULT 'dpdp-2023-v1',
      accepted_at TEXT NOT NULL DEFAULT (datetime('now')),
      ip_address TEXT
    );

    CREATE TABLE IF NOT EXISTS identity_verifications (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider TEXT NOT NULL DEFAULT 'mock',
      reference_id TEXT NOT NULL,
      id_type TEXT NOT NULL DEFAULT 'pan_aadhaar_masked',
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'under_review', 'approved', 'rejected')),
      notes TEXT,
      submitted_at TEXT NOT NULL DEFAULT (datetime('now')),
      reviewed_by TEXT REFERENCES users(id),
      reviewed_at TEXT,
      rejection_reason TEXT
    );

    CREATE TABLE IF NOT EXISTS otp_requests (
      id TEXT PRIMARY KEY,
      mobile TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('owner', 'tenant', 'admin')),
      otp_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      consumed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS refresh_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS properties (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      property_type TEXT NOT NULL CHECK (property_type IN ('house', 'apartment', 'villa', 'studio', 'hostel', 'pg', 'lease')),
      listing_mode TEXT NOT NULL DEFAULT 'rent' CHECK (listing_mode IN ('rent', 'lease', 'sharing')),
      bhk INTEGER NOT NULL DEFAULT 1,
      area_sqft INTEGER NOT NULL CHECK (area_sqft > 0),
      floor INTEGER NOT NULL DEFAULT 1,
      total_floors INTEGER NOT NULL DEFAULT 4,
      age_years INTEGER NOT NULL DEFAULT 2,
      furnishing TEXT NOT NULL CHECK (furnishing IN ('furnished', 'semi_furnished', 'unfurnished')),
      amenities TEXT NOT NULL DEFAULT '[]',
      rent INTEGER NOT NULL CHECK (rent > 0),
      deposit INTEGER NOT NULL DEFAULT 0 CHECK (deposit >= 0),
      maintenance_fee INTEGER NOT NULL DEFAULT 0,
      address TEXT NOT NULL,
      locality TEXT NOT NULL,
      city TEXT NOT NULL,
      pincode TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      available_from TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_verification', 'pending_duplicate_review', 'published', 'stale', 'rented', 'unpublished', 'rejected')),
      version INTEGER NOT NULL DEFAULT 1,
      last_confirmed_at TEXT,
      missed_confirmations INTEGER NOT NULL DEFAULT 0,
      public_token TEXT UNIQUE,
      -- Hostel / PG specific fields
      sharing_type TEXT DEFAULT 'entire' CHECK (sharing_type IN ('entire', 'single', 'double', 'triple', 'dorm')),
      gender_preference TEXT DEFAULT 'any' CHECK (gender_preference IN ('any', 'male', 'female', 'coed')),
      meals_included INTEGER NOT NULL DEFAULT 0,
      curfew_time TEXT,
      beds_available INTEGER,
      total_beds INTEGER,
      attached_bathroom INTEGER NOT NULL DEFAULT 1,
      -- Lease specific fields
      lease_duration_months INTEGER,
      lock_in_months INTEGER,
      lease_type TEXT CHECK (lease_type IS NULL OR lease_type IN ('residential_lease', 'commercial_lease', 'short_term_lease')),
      lease_amount INTEGER,
      notice_period_days INTEGER DEFAULT 30,
      -- Tour fields
      video_tour_url TEXT,
      virtual_tour_rooms TEXT NOT NULL DEFAULT '[]',
      -- Ratings cache
      avg_rating REAL NOT NULL DEFAULT 0,
      review_count INTEGER NOT NULL DEFAULT 0,
      -- Flags
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      deleted_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_properties_city_locality ON properties(city, locality);
    CREATE INDEX IF NOT EXISTS idx_properties_status_rent ON properties(status, rent);
    CREATE INDEX IF NOT EXISTS idx_properties_type ON properties(property_type);
    CREATE INDEX IF NOT EXISTS idx_properties_bhk ON properties(bhk);
    CREATE INDEX IF NOT EXISTS idx_properties_owner ON properties(owner_id);
    CREATE INDEX IF NOT EXISTS idx_properties_geo ON properties(lat, lng);

    CREATE TABLE IF NOT EXISTS property_images (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      object_key TEXT NOT NULL,
      url TEXT NOT NULL,
      caption TEXT,
      room_label TEXT DEFAULT 'General',
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_cover INTEGER NOT NULL DEFAULT 0,
      phash TEXT,
      size_bytes INTEGER,
      mime_type TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS property_documents (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      doc_type TEXT NOT NULL CHECK (doc_type IN ('sale_deed', 'tax_receipt', 'electricity_bill', 'lease_agreement')),
      object_key TEXT NOT NULL,
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ownership_verifications (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      document_id TEXT REFERENCES property_documents(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'under_review', 'approved', 'rejected')),
      reviewed_by TEXT REFERENCES users(id),
      reviewed_at TEXT,
      rejection_reason TEXT,
      submitted_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS duplicate_detection_results (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      status TEXT NOT NULL CHECK (status IN ('clear', 'possible_duplicate', 'confirmed_duplicate')),
      score REAL NOT NULL DEFAULT 0,
      matched_property_id TEXT REFERENCES properties(id),
      matches_json TEXT NOT NULL DEFAULT '[]',
      model_version TEXT NOT NULL DEFAULT 'dup-heuristic-v1',
      admin_decision TEXT CHECK (admin_decision IS NULL OR admin_decision IN ('mark_duplicate', 'not_duplicate', 'merged')),
      admin_notes TEXT,
      reviewed_by TEXT REFERENCES users(id),
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS model_versions (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      version TEXT NOT NULL UNIQUE,
      algorithm TEXT NOT NULL,
      metrics_json TEXT NOT NULL,
      dataset_note TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 0,
      trained_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS rent_estimates (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      predicted_rent INTEGER NOT NULL,
      range_low INTEGER NOT NULL,
      range_high INTEGER NOT NULL,
      label TEXT NOT NULL CHECK (label IN ('below_market', 'fair', 'above_market')),
      model_version TEXT NOT NULL,
      input_snapshot_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS trust_scores (
      property_id TEXT PRIMARY KEY REFERENCES properties(id) ON DELETE CASCADE,
      score INTEGER NOT NULL CHECK (score >= 0 AND score <= 100),
      factors_json TEXT NOT NULL,
      explanation TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS trust_score_history (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      score INTEGER NOT NULL CHECK (score >= 0 AND score <= 100),
      factors_json TEXT NOT NULL,
      trigger_event TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS availability_checks (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      response TEXT NOT NULL DEFAULT 'pending' CHECK (response IN ('pending', 'still_available', 'rented', 'unpublish', 'missed')),
      due_at TEXT NOT NULL,
      responded_at TEXT,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS enquiries (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      tenant_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      message TEXT NOT NULL,
      preferred_contact_time TEXT,
      status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'read', 'responded')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS shortlists (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(tenant_id, property_id)
    );

    CREATE TABLE IF NOT EXISTS property_reports (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      reporter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      reason TEXT NOT NULL CHECK (reason IN ('fake', 'already_rented', 'wrong_details', 'broker', 'other')),
      notes TEXT,
      evidence_url TEXT,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'upheld', 'dismissed', 'needs_info')),
      admin_notes TEXT,
      reviewed_by TEXT REFERENCES users(id),
      reviewed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS qr_codes (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL UNIQUE REFERENCES properties(id) ON DELETE CASCADE,
      public_token TEXT NOT NULL UNIQUE,
      target_url TEXT NOT NULL,
      scan_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'info',
      link_url TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS admin_reviews (
      id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      admin_id TEXT NOT NULL REFERENCES users(id),
      decision TEXT NOT NULL,
      reason TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_id TEXT,
      actor_role TEXT,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      before_json TEXT,
      after_json TEXT,
      ip_address TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- Ratings & Reviews
    CREATE TABLE IF NOT EXISTS property_ratings (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
      title TEXT,
      review_text TEXT NOT NULL,
      owner_reply TEXT,
      replied_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(property_id, user_id)
    );

    -- Public Comments / Q&A
    CREATE TABLE IF NOT EXISTS property_comments (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      parent_id TEXT REFERENCES property_comments(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      deleted_at TEXT
    );

    -- Direct Chat between Tenant and Owner
    CREATE TABLE IF NOT EXISTS chat_threads (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      tenant_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      last_message_at TEXT NOT NULL DEFAULT (datetime('now')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(property_id, tenant_id, owner_id)
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
      sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- House Tour Bookings
    CREATE TABLE IF NOT EXISTS tour_bookings (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      tenant_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      tour_type TEXT NOT NULL CHECK (tour_type IN ('in_person', 'video_call')),
      scheduled_date TEXT NOT NULL,
      scheduled_slot TEXT NOT NULL,
      notes TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'declined', 'completed', 'cancelled')),
      owner_response TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- Copilot Chat History
    CREATE TABLE IF NOT EXISTS copilot_messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
      content TEXT NOT NULL,
      metadata_json TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
}
