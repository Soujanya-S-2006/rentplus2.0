import path from 'path';
import fs from 'fs';
import { Router } from 'express';
import { z } from 'zod';
import { v4 as uuidv4 } from 'uuid';
import { authenticate, requireRole } from '../middleware/auth.js';
import { getDb } from '../db/database.js';
import { fail, ok, safeJsonParse } from '../utils/response.js';
import { calculateAndSaveTrustScore } from '../modules/trustScore.js';
import { ensureQrForProperty } from '../modules/qr.js';
import { createNotification, revokeUserSessions, writeAuditLog } from '../utils/audit.js';
import { signDocumentToken, verifyDocumentToken, hashPassword, isPasswordStrong } from '../utils/crypto.js';
import { config } from '../config.js';

const router = Router();
router.use(authenticate, requireRole('admin'));

function signKycDocumentUrl(docId: string, actorId: string) {
  return `/api/v1/admin/kyc/documents/${docId}/signed?token=${encodeURIComponent(signDocumentToken(docId, actorId, 'kyc_doc'))}`;
}

// GET /api/v1/admin/dashboard/stats — Phase 7 required metrics
router.get('/dashboard/stats', (_req, res) => {
  const db = getDb();
  const c = (sql: string, ...params: any[]) => (db.prepare(sql).get(...params) as any).c as number;
  const totalUsers = c(`SELECT COUNT(*) as c FROM users WHERE deleted_at IS NULL`);
  const tenants = c(`SELECT COUNT(*) as c FROM users WHERE role = 'tenant' AND deleted_at IS NULL`);
  const owners = c(`SELECT COUNT(*) as c FROM users WHERE role = 'owner' AND deleted_at IS NULL`);
  const verifiedOwners = c(`SELECT COUNT(*) as c FROM owner_profiles WHERE kyc_status = 'VERIFIED'`);
  const pendingKyc = c(`SELECT COUNT(*) as c FROM owner_profiles WHERE kyc_status IN ('PENDING','UNDER_REVIEW')`);
  const rejectedKyc = c(`SELECT COUNT(*) as c FROM owner_kyc WHERE status IN ('REJECTED','RESUBMISSION_REQUIRED')`);
  const pendingPropertyVerification = c(`SELECT COUNT(*) as c FROM properties WHERE status IN ('PENDING_VERIFICATION','UNDER_REVIEW') AND deleted_at IS NULL`);
  const approvedProperties = c(`SELECT COUNT(*) as c FROM properties WHERE status = 'APPROVED' AND deleted_at IS NULL`);
  const rejectedProperties = c(`SELECT COUNT(*) as c FROM properties WHERE status = 'REJECTED' AND deleted_at IS NULL`);
  const reportedProperties = c(`SELECT COUNT(DISTINCT property_id) as c FROM property_reports`);
  const pendingDuplicates = c(`SELECT COUNT(*) as c FROM duplicate_detection_results WHERE status IN ('possible_duplicate','confirmed_duplicate') AND admin_decision IS NULL`);
  const openReports = c(`SELECT COUNT(*) as c FROM property_reports WHERE status = 'open'`);
  const byStatus = db.prepare(`SELECT status, COUNT(*) as count FROM properties WHERE deleted_at IS NULL GROUP BY status`).all();
  const byType = db.prepare(`SELECT property_type, COUNT(*) as count FROM properties WHERE deleted_at IS NULL GROUP BY property_type`).all();
  const avgTrust = (db.prepare(`SELECT ROUND(AVG(score), 1) as avg_s FROM trust_scores`).get() as any).avg_s || 0;

  return ok(res, {
    users: { total: totalUsers, tenants, owners, verified_owners: verifiedOwners },
    kyc: { pending: pendingKyc, rejected: rejectedKyc, verified: verifiedOwners },
    properties: {
      total: c(`SELECT COUNT(*) as c FROM properties WHERE deleted_at IS NULL`),
      pending_verification: pendingPropertyVerification,
      approved: approvedProperties,
      rejected: rejectedProperties,
      reported: reportedProperties,
      by_status: byStatus,
      by_type: byType,
    },
    queues: {
      pending_kyc: pendingKyc,
      pending_property_verification: pendingPropertyVerification,
      pending_duplicates: pendingDuplicates,
      open_reports: openReports,
    },
    avg_trust_score: avgTrust,
    verification_notice: 'Manual admin review — no government database or automated KYC verification is claimed.',
  });
});

// GET /api/v1/admin/kyc — canonical owner KYC review queue
router.get('/kyc', (req, res) => {
  const db = getDb();
  const status = String(req.query.status || '').trim();
  const rows = db.prepare(`
    SELECT k.*, u.name as owner_name, u.email as owner_email, u.mobile as owner_mobile, u.status as user_status
    FROM owner_kyc k
    JOIN users u ON u.id = k.owner_id
    ${status ? `WHERE k.status = ?` : ''}
    ORDER BY k.submitted_at DESC
    LIMIT 200
  `).all(...(status ? [status] : [])) as any[];

  const docStmt = db.prepare(`
    SELECT id, doc_category, original_name, mime_type, size_bytes, sha256, uploaded_at
    FROM kyc_documents WHERE kyc_id = ? AND deleted_at IS NULL ORDER BY uploaded_at ASC
  `);
  return ok(res, rows.map((r) => ({
    ...r,
    documents: (docStmt.all(r.id) as any[]).map((d) => ({
      ...d,
      download_url: signKycDocumentUrl(d.id, req.user!.sub),
    })),
  })));
});

// GET /api/v1/admin/kyc/documents/:docId/signed — private KYC document access (admin DB role checked)
router.get('/kyc/documents/:docId/signed', (req, res) => {
  const token = String(req.query.token || '');
  try {
    const payload = verifyDocumentToken(token, 'kyc_doc');
    if (payload.docId !== req.params.docId) return fail(res, 403, 'TOKEN_MISMATCH', 'Signed token does not match document');
    const db = getDb();
    const actor = db.prepare(`SELECT id, role, status FROM users WHERE id = ? AND deleted_at IS NULL`).get(payload.adminId) as any;
    if (!actor || actor.role !== 'admin' || actor.status !== 'active') {
      return fail(res, 403, 'FORBIDDEN', 'Only an active administrator can access KYC documents');
    }
    const doc = db.prepare(`SELECT * FROM kyc_documents WHERE id = ? AND deleted_at IS NULL`).get(req.params.docId) as any;
    if (!doc) return fail(res, 404, 'NOT_FOUND', 'KYC document not found');
    const filePath = path.join(config.kycUploadsDir, path.basename(doc.object_key));
    if (!fs.existsSync(filePath)) return fail(res, 404, 'FILE_MISSING', 'Document file not found in storage');

    writeAuditLog({
      actorId: payload.adminId, actorRole: 'admin', action: 'ADMIN_KYC_DOC_VIEWED',
      entityType: 'kyc_document', entityId: doc.id, ipAddress: req.ip, userAgent: req.headers['user-agent'],
    });
    res.setHeader('Content-Type', doc.mime_type || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${path.basename(doc.original_name).replace(/[^\w.\- ]/g, '_')}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    return fs.createReadStream(filePath).pipe(res);
  } catch {
    return fail(res, 401, 'TOKEN_EXPIRED', 'Signed KYC document link has expired or is invalid');
  }
});

// POST /api/v1/admin/kyc/:id/decision
router.post('/kyc/:id/decision', (req, res) => {
  const schema = z.object({
    decision: z.enum(['UNDER_REVIEW', 'VERIFIED', 'REJECTED', 'RESUBMISSION_REQUIRED']),
    reason: z.string().trim().max(500).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return fail(res, 400, 'VALIDATION_ERROR', 'Invalid KYC decision');
  const { decision, reason } = parsed.data;
  if (['REJECTED', 'RESUBMISSION_REQUIRED'].includes(decision) && (!reason || reason.length < 5)) {
    return fail(res, 400, 'REASON_REQUIRED', 'A clear rejection reason is required for rejection or resubmission requests');
  }

  const db = getDb();
  const kyc = db.prepare(`SELECT * FROM owner_kyc WHERE id = ?`).get(req.params.id) as any;
  if (!kyc) return fail(res, 404, 'NOT_FOUND', 'Owner KYC submission not found');

  const before = { status: kyc.status, rejection_reason: kyc.rejection_reason };
  db.transaction(() => {
    db.prepare(`
      UPDATE owner_kyc SET status = ?, rejection_reason = ?, reviewed_by = ?, reviewed_at = datetime('now') WHERE id = ?
    `).run(decision, reason || null, req.user!.sub, kyc.id);
    db.prepare(`
      UPDATE owner_profiles SET
        kyc_status = ?, ekyc_status = ?, ekyc_verified_at = ?, kyc_reviewed_at = datetime('now'),
        rejection_reason = ?, kyc_reviewed_by = ?
      WHERE user_id = ?
    `).run(
      decision,
      decision === 'VERIFIED' ? 'approved' : decision === 'REJECTED' || decision === 'RESUBMISSION_REQUIRED' ? 'rejected' : 'under_review',
      decision === 'VERIFIED' ? new Date().toISOString() : null,
      reason || null,
      req.user!.sub,
      kyc.owner_id
    );
    // Keep legacy identity_verifications in sync for existing UI/reporting.
    db.prepare(`
      UPDATE identity_verifications SET status = ?, rejection_reason = ?, reviewed_by = ?, reviewed_at = datetime('now')
      WHERE owner_id = ? AND status IN ('pending','under_review')
    `).run(
      decision === 'VERIFIED' ? 'approved' : decision === 'REJECTED' || decision === 'RESUBMISSION_REQUIRED' ? 'rejected' : 'under_review',
      reason || null, req.user!.sub, kyc.owner_id
    );
  })();

  const props = db.prepare(`SELECT id FROM properties WHERE owner_id = ? AND deleted_at IS NULL`).all(kyc.owner_id) as any[];
  for (const p of props) calculateAndSaveTrustScore(p.id, `admin_kyc_${decision.toLowerCase()}`);

  createNotification(
    kyc.owner_id,
    `Owner KYC ${decision.replace('_', ' ').toLowerCase()}`,
    reason || (decision === 'VERIFIED'
      ? 'Your KYC was manually reviewed and approved by a RentPlus administrator. You may now submit properties for verification.'
      : `Your KYC status is now ${decision.replace('_', ' ').toLowerCase()}.`),
    decision === 'VERIFIED' ? 'success' : ['REJECTED', 'RESUBMISSION_REQUIRED'].includes(decision) ? 'warning' : 'info',
    '/owner/dashboard'
  );
  writeAuditLog({
    actorId: req.user!.sub, actorRole: 'admin', action: `ADMIN_KYC_${decision}`,
    entityType: 'owner_kyc', entityId: kyc.id, before, after: { status: decision, reason },
    reason: reason || null, ipAddress: req.ip, userAgent: req.headers['user-agent'],
  });
  return ok(res, { id: kyc.id, owner_id: kyc.owner_id, status: decision, rejection_reason: reason || null });
});

// GET /api/v1/admin/property-verifications — canonical per-property verification queue
router.get('/property-verifications', (req, res) => {
  const db = getDb();
  const status = String(req.query.status || '').trim();
  const rows = db.prepare(`
    SELECT pv.*, p.title as property_title, p.status as property_status, p.rent, p.locality,
           p.address as current_address, p.property_type as current_type,
           u.name as owner_name, op.kyc_status as owner_kyc_status
    FROM property_verifications pv
    JOIN properties p ON p.id = pv.property_id
    JOIN users u ON u.id = pv.owner_id
    LEFT JOIN owner_profiles op ON op.user_id = pv.owner_id
    ${status ? `WHERE pv.status = ?` : ''}
    ORDER BY pv.submitted_at DESC
    LIMIT 200
  `).all(...(status ? [status] : [])) as any[];

  return ok(res, rows.map((r) => {
    const docs = db.prepare(`
      SELECT pd.id, pd.doc_type, pd.original_name, pd.mime_type, pd.size_bytes, pd.status, pd.created_at
      FROM property_documents pd WHERE pd.property_id = ?
    `).all(r.property_id) as any[];
    const images = db.prepare(`SELECT id, url, room_label, caption FROM property_images WHERE property_id = ?`).all(r.property_id);
    return {
      ...r,
      document_ids: safeJsonParse<string[]>(r.document_ids_json, []),
      documents: docs.map((d) => ({ ...d, download_url: `/api/v1/properties/${r.property_id}/documents/${d.id}/sign-url` })),
      images,
    };
  }));
});

// POST /api/v1/admin/property-verifications/:id/decision — ONLY admin approves/rejects listings
router.post('/property-verifications/:id/decision', (req, res) => {
  const schema = z.object({
    decision: z.enum(['UNDER_REVIEW', 'APPROVED', 'REJECTED', 'SUSPENDED']),
    reason: z.string().trim().max(500).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return fail(res, 400, 'VALIDATION_ERROR', 'Invalid property verification decision');
  const { decision, reason } = parsed.data;
  if (['REJECTED', 'SUSPENDED'].includes(decision) && (!reason || reason.length < 5)) {
    return fail(res, 400, 'REASON_REQUIRED', 'A clear reason is required to reject or suspend a listing');
  }

  const db = getDb();
  const pv = db.prepare(`SELECT * FROM property_verifications WHERE id = ?`).get(req.params.id) as any;
  if (!pv) return fail(res, 404, 'NOT_FOUND', 'Property verification record not found');
  const prop = db.prepare(`SELECT * FROM properties WHERE id = ? AND deleted_at IS NULL`).get(pv.property_id) as any;
  if (!prop) return fail(res, 404, 'NOT_FOUND', 'Property not found');
  const ownerProfile = db.prepare(`SELECT kyc_status FROM owner_profiles WHERE user_id = ?`).get(prop.owner_id) as any;
  if (decision === 'APPROVED' && ownerProfile?.kyc_status !== 'VERIFIED') {
    return fail(res, 409, 'OWNER_KYC_REQUIRED', 'Cannot approve a listing whose owner KYC is not VERIFIED');
  }
  const photoCount = (db.prepare(`SELECT COUNT(*) as c FROM property_images WHERE property_id = ?`).get(prop.id) as any).c;
  const docCount = (db.prepare(`SELECT COUNT(*) as c FROM property_documents WHERE property_id = ?`).get(prop.id) as any).c;
  if (decision === 'APPROVED' && (photoCount < 1 || docCount < 1)) {
    return fail(res, 409, 'INCOMPLETE_SUBMISSION', 'A listing requires at least one photo and one ownership/authorization document before approval');
  }

  const statusMap: Record<string, string> = {
    UNDER_REVIEW: 'UNDER_REVIEW',
    APPROVED: 'APPROVED',
    REJECTED: 'REJECTED',
    SUSPENDED: 'SUSPENDED',
  };
  const nextPropStatus = statusMap[decision];
  const before = { verification_status: pv.status, property_status: prop.status };

  db.transaction(() => {
    db.prepare(`
      UPDATE property_verifications SET status = ?, rejection_reason = ?, reviewed_by = ?, reviewed_at = datetime('now') WHERE id = ?
    `).run(decision, reason || null, req.user!.sub, pv.id);
    db.prepare(`
      UPDATE properties SET status = ?, last_confirmed_at = CASE WHEN ? = 'APPROVED' THEN datetime('now') ELSE last_confirmed_at END,
                            version = version + 1, updated_at = datetime('now')
      WHERE id = ?
    `).run(nextPropStatus, decision, prop.id);
    db.prepare(`
      UPDATE ownership_verifications SET status = ?, rejection_reason = ?, reviewed_by = ?, reviewed_at = datetime('now')
      WHERE property_id = ? AND status IN ('PENDING','UNDER_REVIEW','pending','under_review')
    `).run(
      decision === 'APPROVED' ? 'APPROVED' : decision === 'UNDER_REVIEW' ? 'UNDER_REVIEW' : 'REJECTED',
      reason || null, req.user!.sub, prop.id
    );
    if (decision === 'APPROVED') {
      db.prepare(`UPDATE property_documents SET status = 'APPROVED' WHERE property_id = ?`).run(prop.id);
    } else if (decision === 'REJECTED') {
      db.prepare(`UPDATE property_documents SET status = 'REJECTED' WHERE property_id = ?`).run(prop.id);
    }
  })();

  if (decision === 'APPROVED') ensureQrForProperty(prop.id);
  calculateAndSaveTrustScore(prop.id, `admin_property_${decision.toLowerCase()}`);
  createNotification(
    prop.owner_id,
    `Listing ${decision.replace('_', ' ').toLowerCase()}`,
    reason || (decision === 'APPROVED'
      ? `"${prop.title}" was manually approved by an administrator and is now visible to tenants.`
      : `"${prop.title}" status changed to ${decision.replace('_', ' ').toLowerCase()}.`),
    decision === 'APPROVED' ? 'success' : 'warning',
    '/owner/dashboard'
  );
  writeAuditLog({
    actorId: req.user!.sub, actorRole: 'admin', action: `ADMIN_PROPERTY_${decision}`,
    entityType: 'property', entityId: prop.id, before, after: { verification_status: decision, property_status: nextPropStatus, reason },
    reason: reason || null, ipAddress: req.ip, userAgent: req.headers['user-agent'],
  });
  return ok(res, { id: pv.id, property_id: prop.id, status: decision, property_status: nextPropStatus });
});

// Legacy review queue alias (canonical data only; decisions no longer auto-publish)
router.get('/verifications', (req, res) => {
  const db = getDb();
  const status = String(req.query.status || '').trim();
  const legacyMap: Record<string, string> = {
    approved: 'VERIFIED', pending: 'PENDING', under_review: 'UNDER_REVIEW', rejected: 'REJECTED',
  };
  const owners = db.prepare(`
    SELECT k.*, u.name as owner_name, u.email as owner_email, u.mobile as owner_mobile
    FROM owner_kyc k JOIN users u ON u.id = k.owner_id
    ${status ? `WHERE k.status = ?` : ''}
    ORDER BY k.submitted_at DESC
  `).all(...(status ? [legacyMap[status] || status] : []));
  const properties = db.prepare(`
    SELECT pv.*, p.title as property_title, p.locality, p.property_type, p.rent, p.status as property_status,
           u.name as owner_name
    FROM property_verifications pv
    JOIN properties p ON p.id = pv.property_id
    JOIN users u ON u.id = pv.owner_id
    ${status ? `WHERE pv.status = ?` : ''}
    ORDER BY pv.submitted_at DESC
  `).all(...(status ? [status] : []));
  return ok(res, { owners, properties, canonical: true });
});

// Legacy decision alias — explicitly rejects auto-publish shortcuts.
router.post('/verifications/:id/decision', (_req, res) => {
  return fail(
    res,
    410,
    'USE_CANONICAL_ENDPOINT',
    'Use POST /api/v1/admin/kyc/:id/decision or POST /api/v1/admin/property-verifications/:id/decision. Administrators never auto-publish via legacy decision routes.'
  );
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

// POST /api/v1/admin/duplicates/:id/decision — never publishes a listing directly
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

  const prop = db.prepare(`SELECT id, owner_id, title, status FROM properties WHERE id = ?`).get(dup.property_id) as any;
  if (prop) {
    // A "not_duplicate" outcome only returns a pending listing to the admin approval queue; it NEVER publishes.
    const next = parsed.data.decision === 'not_duplicate' && ['PENDING_VERIFICATION', 'UNDER_REVIEW'].includes(prop.status)
      ? 'PENDING_VERIFICATION'
      : parsed.data.decision === 'not_duplicate' && prop.status === 'APPROVED'
        ? 'APPROVED'
        : 'SUSPENDED';
    db.prepare(`UPDATE properties SET status = ? WHERE id = ?`).run(next, prop.id);
    calculateAndSaveTrustScore(prop.id, `duplicate_${parsed.data.decision}`);
    createNotification(
      prop.owner_id,
      `Duplicate Review: ${parsed.data.decision.replace('_', ' ').toUpperCase()}`,
      parsed.data.notes || `Admin completed duplicate screening for "${prop.title}".`,
      next === 'SUSPENDED' ? 'warning' : 'info',
      '/owner/dashboard'
    );
  }

  writeAuditLog({
    actorId: req.user!.sub, actorRole: 'admin', action: `ADMIN_DUPLICATE_${parsed.data.decision.toUpperCase()}`,
    entityType: 'duplicate_detection_result', entityId: dup.id, after: parsed.data, ipAddress: req.ip,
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
    UPDATE property_reports SET status = ?, admin_notes = ?, reviewed_by = ?, reviewed_at = datetime('now') WHERE id = ?
  `).run(parsed.data.decision, parsed.data.notes || null, req.user!.sub, rep.id);

  const prop = db.prepare(`SELECT id, owner_id, title FROM properties WHERE id = ?`).get(rep.property_id) as any;
  if (prop && parsed.data.decision === 'upheld' && parsed.data.unpublish) {
    db.prepare(`UPDATE properties SET status = 'SUSPENDED' WHERE id = ?`).run(prop.id);
  }
  if (prop) calculateAndSaveTrustScore(prop.id, `report_${parsed.data.decision}`);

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
    actorId: req.user!.sub, actorRole: 'admin', action: `ADMIN_REPORT_${parsed.data.decision.toUpperCase()}`,
    entityType: 'property_report', entityId: rep.id, after: parsed.data, ipAddress: req.ip,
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
           u.email_verified_at, u.mobile_verified_at, u.mfa_enabled,
           op.kyc_status,
           (SELECT COUNT(*) FROM properties WHERE owner_id = u.id AND deleted_at IS NULL) as listing_count,
           (SELECT COUNT(*) FROM refresh_tokens WHERE user_id = u.id AND revoked_at IS NULL AND expires_at > datetime('now')) as active_sessions
    FROM users u
    LEFT JOIN owner_profiles op ON op.user_id = u.id
    WHERE u.deleted_at IS NULL
    ORDER BY u.created_at DESC
  `).all();
  return ok(res, users);
});

// GET /api/v1/admin/users/:id/sessions
router.get('/users/:id/sessions', (req, res) => {
  const db = getDb();
  const user = db.prepare(`SELECT id, role, status FROM users WHERE id = ? AND deleted_at IS NULL`).get(req.params.id) as any;
  if (!user) return fail(res, 404, 'NOT_FOUND', 'User not found');
  const sessions = db.prepare(`
    SELECT id, session_id, family_id, ip_address, user_agent, created_at, expires_at, revoked_at
    FROM refresh_tokens WHERE user_id = ? ORDER BY created_at DESC LIMIT 100
  `).all(user.id);
  return ok(res, sessions);
});

// POST /api/v1/admin/users/:id/revoke-sessions
router.post('/users/:id/revoke-sessions', (req, res) => {
  const db = getDb();
  const user = db.prepare(`SELECT id, role FROM users WHERE id = ? AND deleted_at IS NULL`).get(req.params.id) as any;
  if (!user) return fail(res, 404, 'NOT_FOUND', 'User not found');
  const revoked = revokeUserSessions(user.id, 'ADMIN_SESSIONS_REVOKED');
  writeAuditLog({
    actorId: req.user!.sub, actorRole: 'admin', action: 'ADMIN_USER_SESSIONS_REVOKED',
    entityType: 'user', entityId: user.id, after: { revoked }, ipAddress: req.ip,
  });
  return ok(res, { user_id: user.id, revoked_sessions: revoked });
});

// PATCH /api/v1/admin/users/:id — suspend/reactivate, revoking sessions on suspend
router.patch('/users/:id', (req, res) => {
  const schema = z.object({ status: z.enum(['active', 'suspended']) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return fail(res, 400, 'VALIDATION_ERROR', 'Status must be active or suspended');
  const db = getDb();
  const target = db.prepare(`SELECT id, role, status FROM users WHERE id = ? AND deleted_at IS NULL`).get(req.params.id) as any;
  if (!target) return fail(res, 404, 'NOT_FOUND', 'User not found');
  if (target.id === req.user!.sub) return fail(res, 400, 'CANNOT_SUSPEND_SELF', 'You cannot suspend your own admin account');
  if (target.role === 'admin' && parsed.data.status === 'suspended') {
    return fail(res, 400, 'CANNOT_SUSPEND_ADMIN', 'Cannot suspend an administrator account');
  }
  db.prepare(`UPDATE users SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(parsed.data.status, target.id);
  const revoked = parsed.data.status === 'suspended' ? revokeUserSessions(target.id, 'ADMIN_USER_SUSPENDED') : 0;
  if (target.role === 'owner') {
    db.prepare(`UPDATE properties SET status = 'SUSPENDED' WHERE owner_id = ? AND status = 'APPROVED' AND deleted_at IS NULL`).run(target.id);
  }
  writeAuditLog({
    actorId: req.user!.sub, actorRole: 'admin', action: `ADMIN_USER_${parsed.data.status.toUpperCase()}`,
    entityType: 'user', entityId: target.id, before: { status: target.status },
    after: { status: parsed.data.status, revoked_sessions: revoked }, ipAddress: req.ip,
  });
  return ok(res, { id: target.id, status: parsed.data.status, revoked_sessions: revoked });
});

// POST /api/v1/admin/admins — server-side provisioning of additional admins (DB role check only)
router.post('/admins', async (req, res) => {
  const schema = z.object({
    name: z.string().trim().min(2).max(80),
    email: z.string().trim().email(),
    password: z.string().min(10, 'Password must be at least 10 characters').refine(isPasswordStrong, 'Password must include uppercase, lowercase, number and special character'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return fail(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid admin data');
  const db = getDb();
  const email = parsed.data.email.toLowerCase();
  if (db.prepare(`SELECT id FROM users WHERE LOWER(email) = ? AND deleted_at IS NULL`).get(email)) {
    return fail(res, 409, 'EMAIL_EXISTS', 'An account with this email already exists');
  }
  const id = uuidv4();
  db.prepare(`
    INSERT INTO users (id, role, name, email, password_hash, status, email_verified_at, mobile_verified_at, password_changed_at)
    VALUES (?, 'admin', ?, ?, ?, 'active', datetime('now'), datetime('now'), datetime('now'))
  `).run(id, parsed.data.name, email, await hashPassword(parsed.data.password));
  writeAuditLog({
    actorId: req.user!.sub, actorRole: 'admin', action: 'ADMIN_CREATED',
    entityType: 'user', entityId: id, after: { email, role: 'admin' }, ipAddress: req.ip,
  });
  return ok(res, { id, email, role: 'admin' }, 201);
});

// GET /api/v1/admin/audit-logs & /admin-audit-logs — immutable, admin-only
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

router.get('/admin-audit-logs', (_req, res) => {
  const db = getDb();
  const rows = db.prepare(`
    SELECT a.*, u.name as admin_name, u.email as admin_email
    FROM admin_audit_logs a
    LEFT JOIN users u ON u.id = a.admin_id
    ORDER BY a.created_at DESC
    LIMIT 200
  `).all() as any[];
  return ok(res, rows.map((r) => ({
    ...r,
    before: safeJsonParse(r.before_json, null),
    after: safeJsonParse(r.after_json, null),
  })));
});

// POST /api/v1/admin/jobs/availability-sweep
router.post('/jobs/availability-sweep', (req, res) => {
  const db = getDb();
  const staleProps = db.prepare(`
    SELECT id, owner_id, title, missed_confirmations FROM properties
    WHERE status = 'APPROVED' AND deleted_at IS NULL
      AND (last_confirmed_at IS NULL OR julianday('now') - julianday(last_confirmed_at) >= ?)
  `).all(config.availabilityWindowDays) as any[];

  for (const p of staleProps) {
    const misses = (p.missed_confirmations || 0) + 1;
    const nextStatus = misses >= 2 ? 'SUSPENDED' : 'APPROVED';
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
    actorId: req.user!.sub, actorRole: 'admin', action: 'ADMIN_AVAILABILITY_SWEEP_RUN',
    entityType: 'system', after: { flagged_count: staleProps.length }, ipAddress: req.ip,
  });
  return ok(res, { flagged_count: staleProps.length });
});

export default router;
