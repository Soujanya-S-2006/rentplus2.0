import { Router } from 'express';
import { z } from 'zod';
import { v4 as uuidv4 } from 'uuid';
import { authenticate, requireRole } from '../middleware/auth.js';
import { getDb } from '../db/database.js';
import { fail, ok, safeJsonParse } from '../utils/response.js';
import { calculateAndSaveTrustScore } from '../modules/trustScore.js';
import { ensureQrForProperty } from '../modules/qr.js';
import { createNotification, writeAuditLog } from '../utils/audit.js';
import { config } from '../config.js';

const router = Router();

router.use(authenticate, requireRole('admin'));

// GET /api/v1/admin/dashboard/stats
router.get('/dashboard/stats', (_req, res) => {
  const db = getDb();
  const totalUsers = (db.prepare(`SELECT COUNT(*) as c FROM users WHERE deleted_at IS NULL`).get() as any).c;
  const owners = (db.prepare(`SELECT COUNT(*) as c FROM users WHERE role = 'owner' AND deleted_at IS NULL`).get() as any).c;
  const tenants = (db.prepare(`SELECT COUNT(*) as c FROM users WHERE role = 'tenant' AND deleted_at IS NULL`).get() as any).c;
  const byStatus = db.prepare(`SELECT status, COUNT(*) as count FROM properties WHERE deleted_at IS NULL GROUP BY status`).all();
  const byType = db.prepare(`SELECT property_type, COUNT(*) as count FROM properties WHERE deleted_at IS NULL GROUP BY property_type`).all();
  const pendingOwners = (db.prepare(`SELECT COUNT(*) as c FROM identity_verifications WHERE status IN ('pending', 'under_review')`).get() as any).c;
  const pendingProps = (db.prepare(`SELECT COUNT(*) as c FROM ownership_verifications WHERE status IN ('pending', 'under_review')`).get() as any).c;
  const pendingDuplicates = (db.prepare(`SELECT COUNT(*) as c FROM duplicate_detection_results WHERE status IN ('possible_duplicate', 'confirmed_duplicate') AND admin_decision IS NULL`).get() as any).c;
  const openReports = (db.prepare(`SELECT COUNT(*) as c FROM property_reports WHERE status = 'open'`).get() as any).c;
  const avgTrust = (db.prepare(`SELECT ROUND(AVG(score), 1) as avg_s FROM trust_scores`).get() as any).avg_s || 0;

  return ok(res, {
    users: { total: totalUsers, owners, tenants },
    properties: { by_status: byStatus, by_type: byType },
    queues: {
      pending_owners: pendingOwners,
      pending_properties: pendingProps,
      pending_duplicates: pendingDuplicates,
      open_reports: openReports,
    },
    avg_trust_score: avgTrust,
    sandbox_mode: true,
  });
});

// GET /api/v1/admin/verifications?type=owner|property&status=
router.get('/verifications', (req, res) => {
  const db = getDb();
  const type = String(req.query.type || 'all');
  const status = String(req.query.status || '');

  const owners = type === 'property' ? [] : db.prepare(`
    SELECT iv.*, u.name as owner_name, u.email as owner_email, u.mobile as owner_mobile
    FROM identity_verifications iv
    JOIN users u ON u.id = iv.owner_id
    ${status ? `WHERE iv.status = ?` : ''}
    ORDER BY iv.submitted_at DESC
  `).all(...(status ? [status] : []));

  const properties = type === 'owner' ? [] : db.prepare(`
    SELECT ov.*, p.title as property_title, p.locality, p.property_type, p.rent, p.status as property_status,
           u.name as owner_name, d.original_name as doc_name, d.doc_type, d.id as doc_id
    FROM ownership_verifications ov
    JOIN properties p ON p.id = ov.property_id
    JOIN users u ON u.id = ov.owner_id
    LEFT JOIN property_documents d ON d.id = ov.document_id
    ${status ? `WHERE ov.status = ?` : ''}
    ORDER BY ov.submitted_at DESC
  `).all(...(status ? [status] : []));

  return ok(res, { owners, properties });
});

// POST /api/v1/admin/verifications/:id/decision
router.post('/verifications/:id/decision', (req, res) => {
  const schema = z.object({
    type: z.enum(['owner', 'property']),
    decision: z.enum(['approved', 'rejected']),
    reason: z.string().max(500).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return fail(res, 400, 'VALIDATION_ERROR', 'Invalid verification decision');

  const db = getDb();
  const { type, decision, reason } = parsed.data;
  const adminId = req.user!.sub;

  if (type === 'owner') {
    const iv = db.prepare(`SELECT * FROM identity_verifications WHERE id = ?`).get(req.params.id) as any;
    if (!iv) return fail(res, 404, 'NOT_FOUND', 'Owner verification record not found');

    db.prepare(`
      UPDATE identity_verifications
      SET status = ?, reviewed_by = ?, reviewed_at = datetime('now'), rejection_reason = ?
      WHERE id = ?
    `).run(decision, adminId, reason || null, iv.id);

    db.prepare(`
      UPDATE owner_profiles
      SET ekyc_status = ?, ekyc_verified_at = CASE WHEN ? = 'approved' THEN datetime('now') ELSE NULL END,
          rejection_reason = ?
      WHERE user_id = ?
    `).run(decision, decision, reason || null, iv.owner_id);

    // Recalculate trust scores & auto-publish properties whose ownership is also approved
    const props = db.prepare(`SELECT id, status FROM properties WHERE owner_id = ? AND deleted_at IS NULL`).all(iv.owner_id) as any[];
    for (const p of props) {
      calculateAndSaveTrustScore(p.id, `owner_ekyc_${decision}`);
      if (decision === 'approved' && p.status === 'pending_verification') {
        const own = db.prepare(`SELECT status FROM ownership_verifications WHERE property_id = ? ORDER BY submitted_at DESC LIMIT 1`).get(p.id) as any;
        if (own?.status === 'approved') {
          db.prepare(`UPDATE properties SET status = 'published', last_confirmed_at = datetime('now') WHERE id = ?`).run(p.id);
          ensureQrForProperty(p.id);
        }
      }
    }

    createNotification(
      iv.owner_id,
      `Identity Verification ${decision.toUpperCase()}`,
      reason || (decision === 'approved' ? 'Your owner identity verification (Sandbox eKYC) has been approved!' : 'Your verification was rejected. Please resubmit.'),
      decision === 'approved' ? 'success' : 'warning',
      '/owner/dashboard'
    );
    writeAuditLog({ actorId: adminId, actorRole: 'admin', action: `OWNER_VERIFICATION_${decision.toUpperCase()}`, entityType: 'identity_verification', entityId: iv.id, after: { decision, reason }, ipAddress: req.ip });
  } else {
    const ov = db.prepare(`SELECT * FROM ownership_verifications WHERE id = ?`).get(req.params.id) as any;
    if (!ov) return fail(res, 404, 'NOT_FOUND', 'Property ownership record not found');

    db.prepare(`
      UPDATE ownership_verifications
      SET status = ?, reviewed_by = ?, reviewed_at = datetime('now'), rejection_reason = ?
      WHERE id = ?
    `).run(decision, adminId, reason || null, ov.id);

    if (ov.document_id) {
      db.prepare(`UPDATE property_documents SET status = ? WHERE id = ?`).run(decision, ov.document_id);
    }

    const ownerProfile = db.prepare(`SELECT ekyc_status FROM owner_profiles WHERE user_id = ?`).get(ov.owner_id) as any;
    if (decision === 'approved' && ownerProfile?.ekyc_status === 'approved') {
      db.prepare(`UPDATE properties SET status = 'published', last_confirmed_at = datetime('now') WHERE id = ?`).run(ov.property_id);
      ensureQrForProperty(ov.property_id);
    } else if (decision === 'rejected') {
      db.prepare(`UPDATE properties SET status = 'rejected' WHERE id = ?`).run(ov.property_id);
    }

    calculateAndSaveTrustScore(ov.property_id, `ownership_${decision}`);
    createNotification(
      ov.owner_id,
      `Ownership Proof ${decision.toUpperCase()}`,
      reason || (decision === 'approved' ? 'Your ownership proof was approved and your listing is eligible to publish!' : 'Ownership proof was rejected. Please re-upload a clear document.'),
      decision === 'approved' ? 'success' : 'warning',
      '/owner/dashboard'
    );
    writeAuditLog({ actorId: adminId, actorRole: 'admin', action: `OWNERSHIP_${decision.toUpperCase()}`, entityType: 'ownership_verification', entityId: ov.id, after: { decision, reason }, ipAddress: req.ip });
  }

  db.prepare(`
    INSERT INTO admin_reviews (id, entity_type, entity_id, admin_id, decision, reason)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(uuidv4(), `${type}_verification`, req.params.id, adminId, decision, reason || null);

  return ok(res, { id: req.params.id, type, decision });
});

// GET /api/v1/admin/duplicates
router.get('/duplicates', (_req, res) => {
  const db = getDb();
  const rows = db.prepare(`
    SELECT d.*,
           p.title as property_title, p.locality, p.rent, p.address, p.status as property_status,
           (SELECT url FROM property_images WHERE property_id = p.id ORDER BY is_cover DESC, sort_order ASC LIMIT 1) as cover_url,
           m.title as matched_title, m.locality as matched_locality, m.rent as matched_rent, m.address as matched_address,
           (SELECT url FROM property_images WHERE property_id = m.id ORDER BY is_cover DESC, sort_order ASC LIMIT 1) as matched_cover_url
    FROM duplicate_detection_results d
    JOIN properties p ON p.id = d.property_id
    LEFT JOIN properties m ON m.id = d.matched_property_id
    WHERE d.status IN ('possible_duplicate', 'confirmed_duplicate')
    ORDER BY d.admin_decision IS NOT NULL ASC, d.score DESC, d.created_at DESC
  `).all() as any[];

  return ok(res, rows.map((r) => ({ ...r, matches: safeJsonParse<any[]>(r.matches_json, []) })));
});

// POST /api/v1/admin/duplicates/:id/decision
router.post('/duplicates/:id/decision', (req, res) => {
  const schema = z.object({
    decision: z.enum(['mark_duplicate', 'not_duplicate', 'merged']),
    notes: z.string().max(500).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return fail(res, 400, 'VALIDATION_ERROR', 'Invalid duplicate decision');

  const db = getDb();
  const dup = db.prepare(`SELECT * FROM duplicate_detection_results WHERE id = ?`).get(req.params.id) as any;
  if (!dup) return fail(res, 404, 'NOT_FOUND', 'Duplicate record not found');

  db.prepare(`
    UPDATE duplicate_detection_results
    SET admin_decision = ?, admin_notes = ?, reviewed_by = ?, reviewed_at = datetime('now'),
        status = CASE WHEN ? = 'not_duplicate' THEN 'clear' ELSE 'confirmed_duplicate' END
    WHERE id = ?
  `).run(parsed.data.decision, parsed.data.notes || null, req.user!.sub, parsed.data.decision, dup.id);

  const prop = db.prepare(`SELECT id, owner_id, title FROM properties WHERE id = ?`).get(dup.property_id) as any;
  if (prop) {
    if (parsed.data.decision === 'not_duplicate') {
      const ownerProf = db.prepare(`SELECT ekyc_status FROM owner_profiles WHERE user_id = ?`).get(prop.owner_id) as any;
      const ownVer = db.prepare(`SELECT status FROM ownership_verifications WHERE property_id = ? ORDER BY submitted_at DESC LIMIT 1`).get(prop.id) as any;
      const next = ownerProf?.ekyc_status === 'approved' && ownVer?.status === 'approved' ? 'published' : 'pending_verification';
      db.prepare(`UPDATE properties SET status = ? WHERE id = ?`).run(next, prop.id);
      if (next === 'published') ensureQrForProperty(prop.id);
    } else {
      db.prepare(`UPDATE properties SET status = 'unpublished' WHERE id = ?`).run(prop.id);
    }
    calculateAndSaveTrustScore(prop.id, `duplicate_${parsed.data.decision}`);
    createNotification(
      prop.owner_id,
      `Duplicate Review: ${parsed.data.decision.replace('_', ' ').toUpperCase()}`,
      parsed.data.notes || `Admin completed duplicate screening for "${prop.title}".`,
      parsed.data.decision === 'not_duplicate' ? 'success' : 'warning',
      '/owner/dashboard'
    );
  }

  writeAuditLog({
    actorId: req.user!.sub,
    actorRole: 'admin',
    action: `DUPLICATE_${parsed.data.decision.toUpperCase()}`,
    entityType: 'duplicate_detection_result',
    entityId: dup.id,
    after: parsed.data,
    ipAddress: req.ip,
  });

  return ok(res, { id: dup.id, decision: parsed.data.decision });
});

// GET /api/v1/admin/reports
router.get('/reports', (_req, res) => {
  const db = getDb();
  const rows = db.prepare(`
    SELECT r.*, p.title as property_title, p.locality, p.status as property_status,
           u.name as reporter_name, ts.score as trust_score
    FROM property_reports r
    JOIN properties p ON p.id = r.property_id
    JOIN users u ON u.id = r.reporter_id
    LEFT JOIN trust_scores ts ON ts.property_id = p.id
    ORDER BY r.status = 'open' DESC, r.created_at DESC
  `).all();
  return ok(res, rows);
});

// POST /api/v1/admin/reports/:id/decision
router.post('/reports/:id/decision', (req, res) => {
  const schema = z.object({
    decision: z.enum(['upheld', 'dismissed', 'needs_info']),
    notes: z.string().max(500).optional(),
    unpublish: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return fail(res, 400, 'VALIDATION_ERROR', 'Invalid report decision');

  const db = getDb();
  const rep = db.prepare(`SELECT * FROM property_reports WHERE id = ?`).get(req.params.id) as any;
  if (!rep) return fail(res, 404, 'NOT_FOUND', 'Report not found');

  db.prepare(`
    UPDATE property_reports
    SET status = ?, admin_notes = ?, reviewed_by = ?, reviewed_at = datetime('now')
    WHERE id = ?
  `).run(parsed.data.decision, parsed.data.notes || null, req.user!.sub, rep.id);

  const prop = db.prepare(`SELECT id, owner_id, title FROM properties WHERE id = ?`).get(rep.property_id) as any;
  if (prop && parsed.data.decision === 'upheld' && parsed.data.unpublish) {
    db.prepare(`UPDATE properties SET status = 'unpublished' WHERE id = ?`).run(prop.id);
  }
  if (prop) {
    calculateAndSaveTrustScore(prop.id, `report_${parsed.data.decision}`);
  }

  createNotification(
    rep.reporter_id,
    `Report Update: ${parsed.data.decision.toUpperCase()}`,
    parsed.data.notes || `Your report on "${prop?.title || 'listing'}" has been reviewed as ${parsed.data.decision}.`,
    'info',
    `/properties/${rep.property_id}`
  );
  if (prop && parsed.data.decision === 'upheld') {
    createNotification(
      prop.owner_id,
      'Listing Report Upheld',
      parsed.data.notes || `A tenant report against "${prop.title}" was upheld and affected its trust score.`,
      'warning',
      '/owner/dashboard'
    );
  }

  writeAuditLog({
    actorId: req.user!.sub,
    actorRole: 'admin',
    action: `REPORT_${parsed.data.decision.toUpperCase()}`,
    entityType: 'property_report',
    entityId: rep.id,
    after: parsed.data,
    ipAddress: req.ip,
  });

  return ok(res, { id: rep.id, decision: parsed.data.decision });
});

// GET /api/v1/admin/trust-scores
router.get('/trust-scores', (_req, res) => {
  const db = getDb();
  const rows = db.prepare(`
    SELECT p.id, p.title, p.locality, p.property_type, p.status, p.rent,
           ts.score, ts.explanation, ts.updated_at, u.name as owner_name
    FROM properties p
    LEFT JOIN trust_scores ts ON ts.property_id = p.id
    JOIN users u ON u.id = p.owner_id
    WHERE p.deleted_at IS NULL
    ORDER BY COALESCE(ts.score, 0) ASC
  `).all();
  return ok(res, rows);
});

// GET /api/v1/admin/models
router.get('/models', async (_req, res) => {
  const db = getDb();
  const models = db.prepare(`SELECT * FROM model_versions ORDER BY trained_at DESC`).all() as any[];
  const rentDist = db.prepare(`SELECT label, COUNT(*) as count FROM rent_estimates GROUP BY label`).all();
  let aiOnline = false;
  try {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), 900);
    const r = await fetch(`${config.aiServiceUrl}/ai/v1/health`, { signal: c.signal });
    clearTimeout(t);
    aiOnline = r.ok;
  } catch {
    aiOnline = false;
  }
  return ok(res, {
    ai_service_online: aiOnline,
    ai_service_url: config.aiServiceUrl,
    models: models.map((m) => ({ ...m, metrics: safeJsonParse(m.metrics_json, {}), is_active: Boolean(m.is_active) })),
    prediction_distribution: rentDist,
  });
});

// GET /api/v1/admin/users
router.get('/users', (_req, res) => {
  const db = getDb();
  const users = db.prepare(`
    SELECT u.id, u.role, u.name, u.email, u.mobile, u.status, u.created_at,
           op.ekyc_status,
           (SELECT COUNT(*) FROM properties WHERE owner_id = u.id AND deleted_at IS NULL) as listing_count
    FROM users u
    LEFT JOIN owner_profiles op ON op.user_id = u.id
    WHERE u.deleted_at IS NULL
    ORDER BY u.created_at DESC
  `).all();
  return ok(res, users);
});

// PATCH /api/v1/admin/users/:id
router.patch('/users/:id', (req, res) => {
  const schema = z.object({ status: z.enum(['active', 'suspended']) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return fail(res, 400, 'VALIDATION_ERROR', 'Status must be active or suspended');
  const db = getDb();
  const target = db.prepare(`SELECT id, role, status FROM users WHERE id = ?`).get(req.params.id) as any;
  if (!target) return fail(res, 404, 'NOT_FOUND', 'User not found');
  if (target.role === 'admin' && parsed.data.status === 'suspended') {
    return fail(res, 400, 'CANNOT_SUSPEND_ADMIN', 'Cannot suspend an administrator account');
  }
  db.prepare(`UPDATE users SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(parsed.data.status, target.id);
  writeAuditLog({
    actorId: req.user!.sub,
    actorRole: 'admin',
    action: `USER_${parsed.data.status.toUpperCase()}`,
    entityType: 'user',
    entityId: target.id,
    before: { status: target.status },
    after: { status: parsed.data.status },
    ipAddress: req.ip,
  });
  return ok(res, { id: target.id, status: parsed.data.status });
});

// GET /api/v1/admin/audit-logs
router.get('/audit-logs', (req, res) => {
  const db = getDb();
  const actionFilter = String(req.query.action || '').trim();
  const rows = db.prepare(`
    SELECT a.*, u.name as actor_name
    FROM audit_logs a
    LEFT JOIN users u ON u.id = a.actor_id
    ${actionFilter ? `WHERE LOWER(a.action) LIKE ?` : ''}
    ORDER BY a.created_at DESC
    LIMIT 150
  `).all(...(actionFilter ? [`%${actionFilter.toLowerCase()}%`] : [])) as any[];

  return ok(res, rows.map((r) => ({
    ...r,
    before: safeJsonParse(r.before_json, null),
    after: safeJsonParse(r.after_json, null),
  })));
});

// POST /api/v1/admin/jobs/availability-sweep (Manual trigger for pilot demo)
router.post('/jobs/availability-sweep', (req, res) => {
  const db = getDb();
  const staleProps = db.prepare(`
    SELECT id, owner_id, title, missed_confirmations FROM properties
    WHERE status = 'published' AND deleted_at IS NULL
      AND (last_confirmed_at IS NULL OR julianday('now') - julianday(last_confirmed_at) >= ?)
  `).all(config.availabilityWindowDays) as any[];

  for (const p of staleProps) {
    const misses = (p.missed_confirmations || 0) + 1;
    const nextStatus = misses >= 2 ? 'unpublished' : 'stale';
    db.prepare(`UPDATE properties SET status = ?, missed_confirmations = ? WHERE id = ?`).run(nextStatus, misses, p.id);
    calculateAndSaveTrustScore(p.id, 'availability_sweep_stale');
    createNotification(
      p.owner_id,
      'Action Needed: Confirm Availability',
      `Please confirm whether "${p.title}" is still available to keep it live on RentPlus.`,
      'warning',
      '/owner/dashboard'
    );
  }
  writeAuditLog({
    actorId: req.user!.sub,
    actorRole: 'admin',
    action: 'AVAILABILITY_SWEEP_RUN',
    entityType: 'system',
    after: { flagged_count: staleProps.length },
    ipAddress: req.ip,
  });
  return ok(res, { flagged_count: staleProps.length });
});

export default router;
