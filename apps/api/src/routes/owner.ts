import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requireRole } from '../middleware/auth.js';
import { getDb } from '../db/database.js';
import { fail, ok } from '../utils/response.js';
import { calculateAndSaveTrustScore } from '../modules/trustScore.js';

const router = Router();

// PUT /api/v1/owners/me/profile
router.put('/me/profile', authenticate, requireRole('owner'), (req, res) => {
  const schema = z.object({
    name: z.string().trim().min(2).max(80).optional(),
    company_name: z.string().trim().max(100).optional(),
    bio: z.string().trim().max(500).optional(),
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

// POST /api/v1/owners/me/identity-verification — removed fake/mock eKYC path
router.post('/me/identity-verification', authenticate, requireRole('owner'), (_req, res) => {
  return fail(
    res,
    410,
    'ENDPOINT_REPLACED',
    'Simulated last-4 eKYC has been removed. Submit documents through POST /api/v1/owners/kyc/submit for manual admin review.'
  );
});

// GET /api/v1/owners/me/verification-status (canonical KYC status & history)
router.get('/me/verification-status', authenticate, requireRole('owner'), (req, res) => {
  const db = getDb();
  const profile = db.prepare(`SELECT * FROM owner_profiles WHERE user_id = ?`).get(req.user!.sub) as any;
  const history = db.prepare(`
    SELECT id, legal_name, identity_doc_type, verification_method, provider_name, provider_reference,
           status, submitted_at, reviewed_at, rejection_reason
    FROM owner_kyc WHERE owner_id = ? ORDER BY submitted_at DESC LIMIT 20
  `).all(req.user!.sub);
  const legacyHistory = db.prepare(`
    SELECT id, provider, reference_id, id_type, status, notes, submitted_at, reviewed_at, rejection_reason
    FROM identity_verifications WHERE owner_id = ? ORDER BY submitted_at DESC LIMIT 10
  `).all(req.user!.sub);
  const consents = db.prepare(`
    SELECT id, consent_type, policy_version, accepted_at FROM consents WHERE user_id = ? ORDER BY accepted_at DESC LIMIT 10
  `).all(req.user!.sub);
  const documents = db.prepare(`
    SELECT id, kyc_id, doc_category, original_name, mime_type, size_bytes, uploaded_at
    FROM kyc_documents WHERE owner_id = ? AND deleted_at IS NULL ORDER BY uploaded_at DESC
  `).all(req.user!.sub);

  // Recalculate trust scores in case migration/approval changed owner standing
  const props = db.prepare(`SELECT id FROM properties WHERE owner_id = ?`).all(req.user!.sub) as { id: string }[];
  for (const p of props) calculateAndSaveTrustScore(p.id, 'verification_status_read');

  return ok(res, {
    profile,
    status: profile?.kyc_status || 'NOT_SUBMITTED',
    history,
    legacy_history: legacyHistory,
    documents,
    consents,
    verification_notice: 'Manual admin review only — uploaded documents are not government-verified.',
  });
});

export default router;
