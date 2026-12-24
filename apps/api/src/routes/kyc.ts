import fs from 'fs';
import path from 'path';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { v4 as uuidv4 } from 'uuid';
import { authenticate, requireContactVerified, requireRole } from '../middleware/auth.js';
import { uploadRateLimiter } from '../middleware/security.js';
import { getDb } from '../db/database.js';
import { config } from '../config.js';
import { fail, ok } from '../utils/response.js';
import { hashValue } from '../utils/crypto.js';
import { createNotification, writeAuditLog } from '../utils/audit.js';
import { calculateAndSaveTrustScore } from '../modules/trustScore.js';

const router = Router();
router.use(authenticate, requireRole('owner'), requireContactVerified);

const ALLOWED_MIME = new Set(['application/pdf', 'image/jpeg', 'image/png']);
const ALLOWED_EXT: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
};
const CATEGORIES = ['identity_proof', 'address_proof', 'ownership_proof', 'authorization_letter'] as const;
type DocCategory = (typeof CATEGORIES)[number];
const MAX_DOC_BYTES = 8 * 1024 * 1024;

const kycUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, config.kycUploadsDir),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || '.pdf';
      cb(null, `kyc-${uuidv4()}${ext}`);
    },
  }),
  limits: { fileSize: MAX_DOC_BYTES, files: 5 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXT[ext] || !ALLOWED_MIME.has(file.mimetype)) {
      return cb(new Error('Only PDF, JPEG and PNG documents up to 8 MB are allowed.'));
    }
    cb(null, true);
  },
}).fields(
  CATEGORIES.map((category) => ({ name: category, maxCount: 2 }))
);

function magicBytesMatch(filePath: string, mime: string): boolean {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(8);
    fs.readSync(fd, buf, 0, 8, 0);
    if (mime === 'application/pdf') return buf.subarray(0, 4).toString('ascii') === '%PDF';
    if (mime === 'image/jpeg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    if (mime === 'image/png') return buf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    return false;
  } finally {
    fs.closeSync(fd);
  }
}

function safeOriginalName(name: string): string {
  return path.basename(name).replace(/[\x00-\x1f<>:"/\\|?*]/g, '_').slice(0, 120) || 'document';
}

function sha256File(filePath: string): string {
  return hashValue(fs.readFileSync(filePath).toString('base64'));
}

function getKycState(ownerId: string) {
  const db = getDb();
  const profile = db.prepare(`SELECT * FROM owner_profiles WHERE user_id = ?`).get(ownerId) as any;
  const current = db.prepare(`SELECT * FROM owner_kyc WHERE owner_id = ? ORDER BY submitted_at DESC LIMIT 1`).get(ownerId) as any;
  const history = db.prepare(`
    SELECT id, legal_name, identity_doc_type, verification_method, provider_name, status,
           rejection_reason, submitted_at, reviewed_at, created_at
    FROM owner_kyc WHERE owner_id = ? ORDER BY submitted_at DESC LIMIT 20
  `).all(ownerId);
  const documents = db.prepare(`
    SELECT id, kyc_id, doc_category, original_name, mime_type, size_bytes, uploaded_at
    FROM kyc_documents WHERE owner_id = ? AND deleted_at IS NULL ORDER BY uploaded_at DESC
  `).all(ownerId) as any[];
  const consents = db.prepare(`
    SELECT id, consent_type, policy_version, accepted_at FROM consents WHERE user_id = ? ORDER BY accepted_at DESC LIMIT 10
  `).all(ownerId);
  const status = profile?.kyc_status || 'NOT_SUBMITTED';
  return {
    status,
    legacy_ekyc_status: profile?.ekyc_status || 'pending',
    profile: profile ? {
      legal_name: profile.legal_name,
      address_line1: profile.address_line1,
      city: profile.city,
      state: profile.state,
      pincode: profile.pincode,
      kyc_provider: profile.kyc_provider,
      kyc_provider_ref: profile.kyc_provider_ref,
      kyc_submitted_at: profile.kyc_submitted_at,
      kyc_reviewed_at: profile.kyc_reviewed_at,
      kyc_verification_method: profile.kyc_verification_method,
      rejection_reason: profile.rejection_reason,
      consent_accepted_at: profile.consent_accepted_at,
    } : null,
    current,
    history,
    documents,
    consents,
    can_resubmit: ['NOT_SUBMITTED', 'REJECTED', 'RESUBMISSION_REQUIRED'].includes(status),
    verification_notice: 'Owner KYC is reviewed manually by a RentPlus administrator. Uploaded documents are not government-verified.',
    data_retention_days: config.kycDocumentRetentionDays,
  };
}

// POST /api/v1/owners/kyc/submit (multipart/form-data)
router.post('/submit', uploadRateLimiter, (req, res) => {
  kycUpload(req, res, (err) => {
    const files = (req.files || {}) as Record<string, Express.Multer.File[]>;
    const cleanup = () => {
      for (const arr of Object.values(files)) {
        for (const f of arr) {
          if (fs.existsSync(f.path)) fs.unlinkSync(f.path);
        }
      }
    };
    if (err) {
      cleanup();
      return fail(res, 400, 'UPLOAD_ERROR', err.message || 'KYC document upload failed');
    }

    const schema = z.object({
      legal_name: z.string().trim().min(2, 'Full legal name is required').max(100),
      contact_email: z.string().trim().email('Valid contact email is required'),
      contact_mobile: z.string().regex(/^\+?[0-9]{10,13}$/, 'Valid contact mobile is required'),
      address_line1: z.string().trim().min(5, 'Full address is required').max(300),
      address_line2: z.string().trim().max(200).optional().or(z.literal('')),
      city: z.string().trim().min(2).max(100),
      state: z.string().trim().min(2).max(100),
      pincode: z.string().regex(/^[0-9]{6}$/, 'Enter a valid 6-digit pincode'),
      identity_doc_type: z.enum(['passport', 'driving_license', 'voter_id', 'other_government_id']),
      consent_accepted: z.literal('true', { errorMap: () => ({ message: 'Explicit consent to KYC data processing is required' }) }),
      verification_method: z.enum(['manual_review', 'sandbox_simulated']).default('manual_review'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      cleanup();
      return fail(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid KYC submission', parsed.error.flatten());
    }
    if (parsed.data.verification_method === 'sandbox_simulated' && !config.kycSandboxMode) {
      cleanup();
      return fail(res, 400, 'SANDBOX_DISABLED', 'Simulated verification is only available in explicitly labelled development mode');
    }

    const db = getDb();
    const ownerId = req.user!.sub;
    const profile = db.prepare(`SELECT kyc_status FROM owner_profiles WHERE user_id = ?`).get(ownerId) as any;
    if (profile && !['NOT_SUBMITTED', 'REJECTED', 'RESUBMISSION_REQUIRED'].includes(profile.kyc_status)) {
      cleanup();
      return fail(res, 409, 'KYC_IN_PROGRESS', 'A KYC submission is already pending or verified');
    }

    const uploadedDocs: Array<{ category: DocCategory; file: Express.Multer.File; sha256: string }> = [];
    for (const category of CATEGORIES) {
      for (const file of files[category] || []) {
        if (!magicBytesMatch(file.path, file.mimetype)) {
          cleanup();
          return fail(res, 400, 'INVALID_FILE_CONTENT', `File content does not match its type: ${safeOriginalName(file.originalname)}`);
        }
        uploadedDocs.push({ category, file, sha256: sha256File(file.path) });
      }
    }
    const categories = new Set(uploadedDocs.map((d) => d.category));
    if (!categories.has('identity_proof') || !categories.has('address_proof') ||
        (!categories.has('ownership_proof') && !categories.has('authorization_letter'))) {
      cleanup();
      return fail(res, 400, 'MISSING_DOCUMENTS', 'Upload identity proof, address proof, and ownership proof or rental authorization letter');
    }

    const kycId = uuidv4();
    const d = parsed.data;
    db.transaction(() => {
      db.prepare(`
        INSERT INTO owner_kyc (
          id, owner_id, legal_name, contact_email, contact_mobile, address_line1, address_line2,
          city, state, pincode, identity_doc_type, verification_method, provider_name,
          provider_reference, status, consent_accepted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', datetime('now'))
      `).run(
        kycId, ownerId, d.legal_name, d.contact_email, d.contact_mobile, d.address_line1,
        d.address_line2 || null, d.city, d.state, d.pincode, d.identity_doc_type,
        d.verification_method, d.verification_method === 'sandbox_simulated' ? 'sandbox_manual_review' : 'manual_review',
        `RP-KYC-${kycId.slice(0, 8).toUpperCase()}`
      );

      const insertDoc = db.prepare(`
        INSERT INTO kyc_documents (
          id, kyc_id, owner_id, doc_category, object_key, original_name, mime_type, size_bytes, sha256
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const item of uploadedDocs) {
        insertDoc.run(
          uuidv4(), kycId, ownerId, item.category, item.file.filename,
          safeOriginalName(item.file.originalname), item.file.mimetype, item.file.size, item.sha256
        );
      }

      db.prepare(`
        UPDATE owner_profiles SET
          kyc_status = 'PENDING', ekyc_status = 'under_review', legal_name = ?,
          address_line1 = ?, city = ?, state = ?, pincode = ?,
          kyc_provider = ?, kyc_provider_ref = ?, kyc_submitted_at = datetime('now'),
          kyc_verification_method = ?, rejection_reason = NULL, consent_accepted_at = datetime('now')
        WHERE user_id = ?
      `).run(
        d.legal_name, d.address_line1, d.city, d.state, d.pincode,
        d.verification_method === 'sandbox_simulated' ? 'sandbox_manual_review' : 'manual_review',
        `RP-KYC-${kycId.slice(0, 8).toUpperCase()}`, d.verification_method, ownerId
      );

      db.prepare(`INSERT INTO consents (id, user_id, consent_type, policy_version, ip_address) VALUES (?, ?, 'identity_verification_kyc', 'dpdp-2023-v1', ?)`)
        .run(uuidv4(), ownerId, req.ip || null);
    })();

    const ownerProps = db.prepare(`SELECT id FROM properties WHERE owner_id = ?`).all(ownerId) as { id: string }[];
    for (const p of ownerProps) calculateAndSaveTrustScore(p.id, 'owner_kyc_submitted');

    createNotification(
      ownerId,
      'Owner KYC Submitted',
      'Your KYC documents were submitted for manual admin review. No government database verification has been performed.',
      'info',
      '/owner/dashboard'
    );
    writeAuditLog({
      actorId: ownerId, actorRole: 'owner', action: 'KYC_SUBMITTED', entityType: 'owner_kyc',
      entityId: kycId, after: { document_count: uploadedDocs.length, verification_method: d.verification_method },
      ipAddress: req.ip, userAgent: req.headers['user-agent'],
    });

    return ok(res, {
      id: kycId,
      status: 'PENDING',
      verification_method: d.verification_method,
      documents: uploadedDocs.map((x) => ({ category: x.category, original_name: safeOriginalName(x.file.originalname), size_bytes: x.file.size })),
      notice: 'Submitted for manual admin review. Uploaded documents are private and not government-verified.',
    }, 201);
  });
});

// GET /api/v1/owners/kyc/status
router.get('/status', (req, res) => ok(res, getKycState(req.user!.sub)));

// DELETE /api/v1/owners/kyc/documents/:docId (consent / retention control)
router.delete('/documents/:docId', (req, res) => {
  const db = getDb();
  const doc = db.prepare(`SELECT * FROM kyc_documents WHERE id = ? AND owner_id = ? AND deleted_at IS NULL`).get(req.params.docId, req.user!.sub) as any;
  if (!doc) return fail(res, 404, 'NOT_FOUND', 'Document not found');
  const profile = db.prepare(`SELECT kyc_status FROM owner_profiles WHERE user_id = ?`).get(req.user!.sub) as any;
  if (['PENDING', 'UNDER_REVIEW', 'VERIFIED'].includes(profile?.kyc_status)) {
    return fail(res, 409, 'DOCUMENT_LOCKED', 'Documents cannot be deleted while KYC is pending, under review or verified');
  }
  db.prepare(`UPDATE kyc_documents SET deleted_at = datetime('now') WHERE id = ?`).run(doc.id);
  const filePath = path.join(config.kycUploadsDir, doc.object_key);
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  writeAuditLog({ actorId: req.user!.sub, actorRole: 'owner', action: 'KYC_DOCUMENT_DELETED', entityType: 'kyc_document', entityId: doc.id, ipAddress: req.ip });
  return ok(res, { deleted: true });
});

// POST /api/v1/owners/kyc/withdraw-consent (erases private KYC docs & resets status)
router.post('/withdraw-consent', (req, res) => {
  const db = getDb();
  const ownerId = req.user!.sub;
  const docs = db.prepare(`SELECT id, object_key FROM kyc_documents WHERE owner_id = ? AND deleted_at IS NULL`).all(ownerId) as any[];
  db.transaction(() => {
    db.prepare(`UPDATE kyc_documents SET deleted_at = datetime('now') WHERE owner_id = ? AND deleted_at IS NULL`).run(ownerId);
    db.prepare(`UPDATE owner_profiles SET kyc_status = 'NOT_SUBMITTED', ekyc_status = 'pending', rejection_reason = NULL, kyc_provider = NULL, kyc_provider_ref = NULL WHERE user_id = ?`).run(ownerId);
  })();
  for (const doc of docs) {
    const filePath = path.join(config.kycUploadsDir, doc.object_key);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  }
  writeAuditLog({ actorId: ownerId, actorRole: 'owner', action: 'KYC_CONSENT_WITHDRAWN', entityType: 'owner_kyc', entityId: ownerId, ipAddress: req.ip });
  return ok(res, { withdrawn: true, documents_deleted: docs.length, kyc_status: 'NOT_SUBMITTED' });
});

export default router;
