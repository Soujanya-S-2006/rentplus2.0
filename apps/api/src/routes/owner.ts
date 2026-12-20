import { Router } from 'express';
import { z } from 'zod';
import { v4 as uuidv4 } from 'uuid';
import { authenticate, requireRole } from '../middleware/auth.js';
import { getDb } from '../db/database.js';
import { ekycProvider } from '../adapters/ekyc.js';
import { createNotification, writeAuditLog } from '../utils/audit.js';
import { fail, ok } from '../utils/response.js';
import { calculateAndSaveTrustScore } from '../modules/trustScore.js';

const router = Router();

// PUT /api/v1/owners/me/profile
router.put('/me/profile', authenticate, requireRole('owner'), (req, res) => {
  const schema = z.object({
    name: z.string().min(2).max(80).optional(),
    company_name: z.string().max(100).optional(),
    bio: z.string().max(500).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return fail(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid profile data');

  const db = getDb();
  if (parsed.data.name) {
    db.prepare(`UPDATE users SET name = ?, updated_at = datetime('now') WHERE id = ?`).run(parsed.data.name, req.user!.sub);
  }
  db.prepare(`
    INSERT INTO owner_profiles (user_id, company_name, bio)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      company_name = COALESCE(excluded.company_name, owner_profiles.company_name),
      bio = COALESCE(excluded.bio, owner_profiles.bio)
  `).run(req.user!.sub, parsed.data.company_name || null, parsed.data.bio || null);

  return ok(res, db.prepare(`SELECT * FROM owner_profiles WHERE user_id = ?`).get(req.user!.sub));
});

// POST /api/v1/owners/me/identity-verification (eKYC adapter + DPDP consent)
router.post('/me/identity-verification', authenticate, requireRole('owner'), async (req, res) => {
  const schema = z.object({
    full_name: z.string().min(2).max(100),
    id_type: z.enum(['pan_masked', 'aadhaar_masked', 'driving_license_masked']).default('aadhaar_masked'),
    id_last4: z.string().regex(/^[0-9A-Za-z]{4}$/, 'Provide only the last 4 digits/characters (we never store full ID numbers)'),
    consent_accepted: z.literal(true, { errorMap: () => ({ message: 'Explicit DPDP Act 2023 consent is required before verification' }) }),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return fail(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid eKYC request');
  }

  const db = getDb();
  const ownerId = req.user!.sub;

  // Record explicit DPDP Act 2023 consent
  db.prepare(`
    INSERT INTO consents (id, user_id, consent_type, policy_version, ip_address)
    VALUES (?, ?, 'identity_verification_kyc', 'dpdp-2023-v1', ?)
  `).run(uuidv4(), ownerId, req.ip || null);

  const result = await ekycProvider.verify({
    ownerId,
    fullName: parsed.data.full_name,
    idType: parsed.data.id_type,
    maskedIdLast4: parsed.data.id_last4,
  });

  const verId = uuidv4();
  db.prepare(`
    INSERT INTO identity_verifications (id, owner_id, provider, reference_id, id_type, status, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(verId, ownerId, result.provider, result.referenceId, parsed.data.id_type, result.status, result.notes);

  db.prepare(`
    INSERT INTO owner_profiles (user_id, ekyc_status, ekyc_ref_id, rejection_reason)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      ekyc_status = excluded.ekyc_status,
      ekyc_ref_id = excluded.ekyc_ref_id,
      rejection_reason = CASE WHEN excluded.ekyc_status = 'rejected' THEN ? ELSE NULL END
  `).run(ownerId, result.status, result.referenceId, result.status === 'rejected' ? result.notes : null, result.notes);

  // Recalculate trust scores for owner's properties
  const ownerProps = db.prepare(`SELECT id FROM properties WHERE owner_id = ?`).all(ownerId) as { id: string }[];
  for (const p of ownerProps) {
    calculateAndSaveTrustScore(p.id, 'owner_ekyc_submitted');
  }

  createNotification(
    ownerId,
    result.status === 'rejected' ? 'eKYC Verification Rejected (Sandbox)' : 'eKYC Submitted (Sandbox Mode)',
    result.notes,
    result.status === 'rejected' ? 'warning' : 'info',
    '/owner/dashboard'
  );

  writeAuditLog({
    actorId: ownerId,
    actorRole: 'owner',
    action: 'EKYC_SUBMITTED',
    entityType: 'identity_verification',
    entityId: verId,
    after: { provider: result.provider, referenceId: result.referenceId, status: result.status },
    ipAddress: req.ip,
  });

  return ok(res, { id: verId, ...result, sandbox_mode: true }, 201);
});

// GET /api/v1/owners/me/verification-status
router.get('/me/verification-status', authenticate, requireRole('owner'), (req, res) => {
  const db = getDb();
  const profile = db.prepare(`SELECT * FROM owner_profiles WHERE user_id = ?`).get(req.user!.sub);
  const history = db.prepare(`
    SELECT id, provider, reference_id, id_type, status, notes, submitted_at, reviewed_at, rejection_reason
    FROM identity_verifications WHERE owner_id = ? ORDER BY submitted_at DESC LIMIT 10
  `).all(req.user!.sub);
  const consents = db.prepare(`
    SELECT id, consent_type, policy_version, accepted_at FROM consents WHERE user_id = ? ORDER BY accepted_at DESC LIMIT 5
  `).all(req.user!.sub);

  return ok(res, { profile, history, consents, sandbox_mode: true });
});

export default router;
