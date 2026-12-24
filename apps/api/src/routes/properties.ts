import path from 'path';
import fs from 'fs';
import { Router } from 'express';
import { z } from 'zod';
import { v4 as uuidv4 } from 'uuid';
import multer from 'multer';
import {
  authenticate,
  optionalAuth,
  requireContactVerified,
  requireRole,
  requireVerifiedOwner,
} from '../middleware/auth.js';
import { uploadRateLimiter } from '../middleware/security.js';
import { getDb } from '../db/database.js';
import { config } from '../config.js';
import { buildGoogleMapsLinks, fail, ok, safeJsonParse } from '../utils/response.js';
import { predictFairRent, runDuplicateCheck, saveRentEstimate } from '../adapters/ai.js';
import { calculateAndSaveTrustScore } from '../modules/trustScore.js';
import { ensureQrForProperty, generateQrPngBuffer, generateQrSvgString } from '../modules/qr.js';
import { createNotification, writeAuditLog } from '../utils/audit.js';
import { signDocumentToken, verifyDocumentToken } from '../utils/crypto.js';

const router = Router();

for (const dir of [config.publicUploadsDir, config.privateUploadsDir]) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

const DOC_TYPES = ['sale_deed', 'tax_receipt', 'electricity_bill', 'lease_agreement', 'authorization_letter'] as const;
const MATERIAL_FIELDS = new Set([
  'title', 'description', 'property_type', 'listing_mode', 'bhk', 'area_sqft', 'rent',
  'deposit', 'address', 'locality', 'city', 'pincode', 'amenities', 'furnishing',
]);

const isPublicStatus = (status: string) => status === 'APPROVED';

function isPubliclyVisible(prop: any, db = getDb()): boolean {
  if (!isPublicStatus(prop.status)) return false;
  const owner = db.prepare(`
    SELECT u.status, u.deleted_at, op.kyc_status
    FROM users u LEFT JOIN owner_profiles op ON op.user_id = u.id
    WHERE u.id = ?
  `).get(prop.owner_id) as any;
  return Boolean(owner && owner.status === 'active' && !owner.deleted_at && owner.kyc_status === 'VERIFIED');
}

function ensureVerificationRecord(propId: string, ownerId: string, status: 'PENDING_VERIFICATION' | 'UNDER_REVIEW') {
  const db = getDb();
  const existing = db.prepare(`SELECT id FROM property_verifications WHERE property_id = ? ORDER BY submitted_at DESC LIMIT 1`).get(propId) as any;
  const prop = db.prepare(`SELECT address, property_type FROM properties WHERE id = ?`).get(propId) as any;
  const owner = db.prepare(`SELECT name, email, mobile FROM users WHERE id = ?`).get(ownerId) as any;
  const docs = db.prepare(`SELECT id FROM property_documents WHERE property_id = ?`).all(propId) as any[];
  const photoCount = (db.prepare(`SELECT COUNT(*) as c FROM property_images WHERE property_id = ?`).get(propId) as any).c;

  if (existing) {
    db.prepare(`
      UPDATE property_verifications
      SET status = ?, property_address = ?, property_type = ?, representative_name = ?,
          representative_email = ?, representative_mobile = ?, document_ids_json = ?,
          photo_count = ?, submitted_at = datetime('now'), rejection_reason = NULL
      WHERE id = ?
    `).run(
      status, prop.address, prop.property_type, owner?.name || 'Owner',
      owner?.email || null, owner?.mobile || null, JSON.stringify(docs.map((d) => d.id)),
      photoCount, existing.id
    );
    return existing.id as string;
  }
  const id = uuidv4();
  db.prepare(`
    INSERT INTO property_verifications (
      id, property_id, owner_id, property_address, property_type, representative_name,
      representative_email, representative_mobile, document_ids_json, photo_count, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id, propId, ownerId, prop.address, prop.property_type, owner?.name || 'Owner',
    owner?.email || null, owner?.mobile || null, JSON.stringify(docs.map((d) => d.id)),
    photoCount, status
  );
  return id;
}

function resetApprovalOnMaterialChange(prop: any, reason: string) {
  const db = getDb();
  if (prop.status !== 'APPROVED') return false;
  db.prepare(`
    UPDATE properties SET status = 'PENDING_VERIFICATION', version = version + 1, updated_at = datetime('now')
    WHERE id = ?
  `).run(prop.id);
  ensureVerificationRecord(prop.id, prop.owner_id, 'PENDING_VERIFICATION');
  writeAuditLog({
    actorId: prop.owner_id, actorRole: 'owner', action: 'PROPERTY_REAPPROVAL_REQUIRED',
    entityType: 'property', entityId: prop.id, reason, ipAddress: null,
  });
  createNotification(
    prop.owner_id,
    'Listing Pending Re-approval',
    `Your changes to "${prop.title}" require administrator approval before the listing is visible again.`,
    'warning',
    '/owner/dashboard'
  );
  return true;
}

const imageStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, config.publicUploadsDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.jpg';
    cb(null, `prop-${uuidv4()}${ext}`);
  },
});

const uploadImages = multer({
  storage: imageStorage,
  limits: { fileSize: 5 * 1024 * 1024, files: 10 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowed.includes(file.mimetype)) {
      return cb(new Error('Only JPEG, PNG, and WebP images are allowed (max 5MB each).'));
    }
    cb(null, true);
  },
});

const docStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, config.privateUploadsDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.pdf';
    cb(null, `doc-${uuidv4()}${ext}`);
  },
});

const uploadDoc = multer({
  storage: docStorage,
  limits: { fileSize: 8 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['application/pdf', 'image/jpeg', 'image/png', 'text/plain'];
    if (!allowed.includes(file.mimetype)) {
      return cb(new Error('Only PDF, JPEG, PNG, or TXT documents are allowed (max 8MB).'));
    }
    cb(null, true);
  },
});

function magicBytesMatch(filePath: string, mime: string): boolean {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(8);
    fs.readSync(fd, buf, 0, 8, 0);
    if (mime === 'application/pdf') return buf.subarray(0, 4).toString('ascii') === '%PDF';
    if (mime === 'image/jpeg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    if (mime === 'image/png') return buf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    if (mime === 'text/plain') return !buf.includes(0);
    return false;
  } finally {
    fs.closeSync(fd);
  }
}

const propertySchema = z.object({
  title: z.string().min(5, 'Title must be at least 5 characters').max(140),
  description: z.string().min(20, 'Description must be at least 20 characters').max(3000),
  property_type: z.enum(['house', 'apartment', 'villa', 'studio', 'hostel', 'pg', 'lease']),
  listing_mode: z.enum(['rent', 'lease', 'sharing']).default('rent'),
  bhk: z.coerce.number().int().min(1).max(10).default(1),
  area_sqft: z.coerce.number().int().min(80, 'Area must be at least 80 sq ft').max(50000),
  floor: z.coerce.number().int().min(0).max(100).default(1),
  total_floors: z.coerce.number().int().min(1).max(100).default(4),
  age_years: z.coerce.number().int().min(0).max(100).default(2),
  furnishing: z.enum(['furnished', 'semi_furnished', 'unfurnished']).default('semi_furnished'),
  amenities: z.array(z.string().max(60)).max(30).default([]),
  rent: z.coerce.number().int().min(1000, 'Rent must be at least ₹1,000'),
  deposit: z.coerce.number().int().min(0).default(0),
  maintenance_fee: z.coerce.number().int().min(0).default(0),
  address: z.string().min(5, 'Full address is required').max(300),
  locality: z.string().min(2, 'Locality is required').max(100),
  city: z.string().min(2).max(100).default('Bengaluru'),
  pincode: z.string().regex(/^[0-9]{6}$/, 'Enter a valid 6-digit pincode'),
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  available_from: z.string().min(4),
  sharing_type: z.enum(['entire', 'single', 'double', 'triple', 'dorm']).default('entire'),
  gender_preference: z.enum(['any', 'male', 'female', 'coed']).default('any'),
  meals_included: z.boolean().default(false),
  curfew_time: z.string().max(80).nullable().optional(),
  beds_available: z.coerce.number().int().min(0).max(500).nullable().optional(),
  total_beds: z.coerce.number().int().min(0).max(500).nullable().optional(),
  attached_bathroom: z.boolean().default(true),
  lease_duration_months: z.coerce.number().int().min(1).max(120).nullable().optional(),
  lock_in_months: z.coerce.number().int().min(0).max(60).nullable().optional(),
  lease_type: z.enum(['residential_lease', 'commercial_lease', 'short_term_lease']).nullable().optional(),
  lease_amount: z.coerce.number().int().min(0).nullable().optional(),
  notice_period_days: z.coerce.number().int().min(0).max(180).default(30),
  video_tour_url: z.string().url('Enter a valid video tour URL').optional().or(z.literal('')).nullable(),
});

function hydrateProperty(prop: any, viewer?: { sub: string; role: string }) {
  const db = getDb();
  const images = db
    .prepare(`SELECT * FROM property_images WHERE property_id = ? ORDER BY is_cover DESC, sort_order ASC`)
    .all(prop.id) as any[];
  const owner = db
    .prepare(`
      SELECT u.id, u.name, u.email, u.mobile, op.kyc_status, op.company_name, op.bio, op.response_rate
      FROM users u
      LEFT JOIN owner_profiles op ON op.user_id = u.id
      WHERE u.id = ?
    `)
    .get(prop.owner_id) as any;
  const trust = db.prepare(`SELECT * FROM trust_scores WHERE property_id = ?`).get(prop.id) as any;
  const trustHistory = db
    .prepare(`SELECT id, score, trigger_event, created_at FROM trust_score_history WHERE property_id = ? ORDER BY created_at DESC LIMIT 10`)
    .all(prop.id);
  const rentEst = db
    .prepare(`SELECT * FROM rent_estimates WHERE property_id = ? ORDER BY created_at DESC LIMIT 1`)
    .get(prop.id) as any;
  const ownership = db
    .prepare(`SELECT id, status, submitted_at, reviewed_at, rejection_reason FROM ownership_verifications WHERE property_id = ? ORDER BY submitted_at DESC LIMIT 1`)
    .get(prop.id) as any;
  const verification = db
    .prepare(`SELECT id, status, rejection_reason, submitted_at, reviewed_at FROM property_verifications WHERE property_id = ? ORDER BY submitted_at DESC LIMIT 1`)
    .get(prop.id) as any;
  const dup = db
    .prepare(`SELECT id, status, score, admin_decision, matches_json, model_version, created_at FROM duplicate_detection_results WHERE property_id = ? ORDER BY created_at DESC LIMIT 1`)
    .get(prop.id) as any;
  const qr = db.prepare(`SELECT public_token, target_url, scan_count FROM qr_codes WHERE property_id = ?`).get(prop.id) as any;
  // Private ownership docs are visible ONLY to the listing owner or an admin.
  const docs = viewer && (viewer.role === 'admin' || viewer.sub === prop.owner_id)
    ? db.prepare(`SELECT id, doc_type, original_name, mime_type, size_bytes, status, created_at FROM property_documents WHERE property_id = ?`).all(prop.id)
    : [];

  let contactRevealed = false;
  let isShortlisted = false;
  if (viewer) {
    if (viewer.role === 'admin' || viewer.sub === prop.owner_id) {
      contactRevealed = true;
    } else {
      const enq = db.prepare(`SELECT id FROM enquiries WHERE property_id = ? AND tenant_id = ? LIMIT 1`).get(prop.id, viewer.sub);
      const chat = db.prepare(`SELECT id FROM chat_threads WHERE property_id = ? AND tenant_id = ? LIMIT 1`).get(prop.id, viewer.sub);
      contactRevealed = Boolean(enq || chat);
      const sl = db.prepare(`SELECT id FROM shortlists WHERE property_id = ? AND tenant_id = ?`).get(prop.id, viewer.sub);
      isShortlisted = Boolean(sl);
    }
  }

  return {
    ...prop,
    amenities: safeJsonParse<string[]>(prop.amenities, []),
    virtual_tour_rooms: safeJsonParse<any[]>(prop.virtual_tour_rooms, []),
    meals_included: Boolean(prop.meals_included),
    attached_bathroom: Boolean(prop.attached_bathroom),
    images,
    owner: owner
      ? {
          id: owner.id,
          name: owner.name,
          kyc_status: owner.kyc_status || 'NOT_SUBMITTED',
          verified: owner.kyc_status === 'VERIFIED',
          company_name: owner.company_name,
          bio: owner.bio,
          response_rate: owner.response_rate || 95,
          mobile: contactRevealed ? owner.mobile : null,
          email: contactRevealed ? owner.email : null,
          contact_revealed: contactRevealed,
        }
      : null,
    trust: trust
      ? {
          score: trust.score,
          explanation: trust.explanation,
          factors: safeJsonParse<any[]>(trust.factors_json, []),
          updated_at: trust.updated_at,
          history: trustHistory,
        }
      : { score: 0, explanation: 'Pending calculation', factors: [], history: [] },
    rent_estimate: rentEst || null,
    ownership_verification: ownership || null,
    verification,
    duplicate_check: dup
      ? { ...dup, matches: safeJsonParse<any[]>(dup.matches_json, []) }
      : null,
    qr: isPublicStatus(prop.status) || (viewer && (viewer.role === 'admin' || viewer.sub === prop.owner_id)) ? qr || null : null,
    documents: docs,
    is_shortlisted: isShortlisted,
    ...buildGoogleMapsLinks(prop.lat, prop.lng, prop.address),
  };
}

// POST /api/v1/properties — creates a DRAFT only; never publishes.
router.post('/', authenticate, requireRole('owner'), requireContactVerified, async (req, res) => {
  const parsed = propertySchema.safeParse(req.body);
  if (!parsed.success) {
    return fail(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid property details', parsed.error.flatten());
  }
  const d = parsed.data;
  const db = getDb();
  const id = uuidv4();
  const mode = d.property_type === 'lease' ? 'lease' : d.property_type === 'pg' || d.property_type === 'hostel' ? 'sharing' : d.listing_mode;

  db.prepare(`
    INSERT INTO properties (
      id, owner_id, title, description, property_type, listing_mode, bhk, area_sqft,
      floor, total_floors, age_years, furnishing, amenities, rent, deposit, maintenance_fee,
      address, locality, city, pincode, lat, lng, available_from, status, version,
      sharing_type, gender_preference, meals_included, curfew_time, beds_available, total_beds,
      attached_bathroom, lease_duration_months, lock_in_months, lease_type, lease_amount,
      notice_period_days, video_tour_url
    ) VALUES (
      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT', 1,
      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    )
  `).run(
    id, req.user!.sub, d.title, d.description, d.property_type, mode, d.bhk, d.area_sqft,
    d.floor, d.total_floors, d.age_years, d.furnishing, JSON.stringify(d.amenities), d.rent, d.deposit, d.maintenance_fee,
    d.address, d.locality, d.city, d.pincode, d.lat, d.lng, d.available_from,
    d.sharing_type, d.gender_preference, d.meals_included ? 1 : 0, d.curfew_time || null, d.beds_available ?? null, d.total_beds ?? null,
    d.attached_bathroom ? 1 : 0, d.lease_duration_months ?? null, d.lock_in_months ?? null, d.lease_type ?? null, d.lease_amount ?? null,
    d.notice_period_days, d.video_tour_url || null
  );

  const est = await predictFairRent({
    property_type: d.property_type,
    listing_mode: mode,
    locality: d.locality,
    city: d.city,
    bhk: d.bhk,
    area_sqft: d.area_sqft,
    furnishing: d.furnishing,
    amenities: d.amenities,
    floor: d.floor,
    age_years: d.age_years,
    sharing_type: d.sharing_type,
    meals_included: d.meals_included,
    asking_rent: d.rent,
  });
  saveRentEstimate(id, est, { locality: d.locality, bhk: d.bhk, area_sqft: d.area_sqft, property_type: d.property_type });
  calculateAndSaveTrustScore(id, 'draft_created');
  writeAuditLog({ actorId: req.user!.sub, actorRole: 'owner', action: 'PROPERTY_CREATED', entityType: 'property', entityId: id, ipAddress: req.ip });

  const prop = db.prepare(`SELECT * FROM properties WHERE id = ?`).get(id);
  return ok(res, hydrateProperty(prop, req.user), 201);
});

// GET /api/v1/properties/mine
router.get('/mine', authenticate, requireRole('owner'), (req, res) => {
  const db = getDb();
  const rows = db.prepare(`
    SELECT p.*,
           ts.score as trust_score,
           re.label as rent_label, re.predicted_rent,
           ov.status as ownership_status,
           pv.status as verification_status, pv.rejection_reason as verification_rejection_reason,
           (SELECT url FROM property_images WHERE property_id = p.id ORDER BY is_cover DESC, sort_order ASC LIMIT 1) as cover_url,
           (SELECT COUNT(*) FROM property_images WHERE property_id = p.id) as image_count,
           (SELECT COUNT(*) FROM property_documents WHERE property_id = p.id) as document_count,
           (SELECT COUNT(*) FROM enquiries WHERE property_id = p.id AND status = 'new') as new_enquiries,
           (SELECT COUNT(*) FROM tour_bookings WHERE property_id = p.id AND status = 'pending') as pending_tours,
           (SELECT status FROM duplicate_detection_results WHERE property_id = p.id ORDER BY created_at DESC LIMIT 1) as duplicate_status
    FROM properties p
    LEFT JOIN trust_scores ts ON ts.property_id = p.id
    LEFT JOIN rent_estimates re ON re.id = (SELECT id FROM rent_estimates WHERE property_id = p.id ORDER BY created_at DESC LIMIT 1)
    LEFT JOIN ownership_verifications ov ON ov.id = (SELECT id FROM ownership_verifications WHERE property_id = p.id ORDER BY submitted_at DESC LIMIT 1)
    LEFT JOIN property_verifications pv ON pv.id = (SELECT id FROM property_verifications WHERE property_id = p.id ORDER BY submitted_at DESC LIMIT 1)
    WHERE p.owner_id = ? AND p.deleted_at IS NULL
    ORDER BY p.updated_at DESC
  `).all(req.user!.sub) as any[];

  return ok(
    res,
    rows.map((r) => ({
      ...r,
      amenities: safeJsonParse<string[]>(r.amenities, []),
      meals_included: Boolean(r.meals_included),
      ...buildGoogleMapsLinks(r.lat, r.lng, r.address),
    }))
  );
});

// GET /api/v1/properties/documents/:docId/signed — signed URL download; validates live session, actor and DB role.
router.get('/documents/:docId/signed', authenticate, (req, res) => {
  const token = String(req.query.token || '');
  if (!token) return fail(res, 401, 'TOKEN_REQUIRED', 'Signed document token is required');
  try {
    const payload = verifyDocumentToken(token, 'private_doc');
    if (payload.docId !== req.params.docId) {
      return fail(res, 403, 'TOKEN_MISMATCH', 'Signed token does not match document');
    }
    if (req.user!.role !== 'admin' && payload.adminId !== req.user!.sub) {
      return fail(res, 403, 'FORBIDDEN', 'Signed link was issued for another user');
    }
    const db = getDb();
    const doc = db.prepare(`SELECT * FROM property_documents WHERE id = ?`).get(req.params.docId) as any;
    if (!doc) return fail(res, 404, 'NOT_FOUND', 'Document not found');

    const actor = db.prepare(`SELECT id, role, status FROM users WHERE id = ? AND deleted_at IS NULL`).get(payload.adminId) as any;
    const authorized = Boolean(actor && actor.status === 'active' && (actor.role === 'admin' || actor.id === doc.owner_id));
    if (!authorized) return fail(res, 403, 'FORBIDDEN', 'Signed link issuer is not authorized to view this document');

    const filePath = path.join(config.privateUploadsDir, path.basename(doc.object_key));
    if (!fs.existsSync(filePath)) return fail(res, 404, 'FILE_MISSING', 'Document file not found in storage');

    writeAuditLog({
      actorId: payload.adminId,
      actorRole: actor.role,
      action: 'PRIVATE_DOC_VIEWED',
      entityType: 'property_document',
      entityId: doc.id,
      ipAddress: req.ip,
    });
    res.setHeader('Content-Type', doc.mime_type || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${path.basename(doc.original_name).replace(/[^\w.\- ]/g, '_')}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    return fs.createReadStream(filePath).pipe(res);
  } catch {
    return fail(res, 401, 'TOKEN_EXPIRED', 'Signed document link has expired or is invalid');
  }
});

// GET /api/v1/properties/:id/documents/:docId/sign-url
router.get('/:id/documents/:docId/sign-url', authenticate, (req, res) => {
  const db = getDb();
  const doc = db.prepare(`SELECT * FROM property_documents WHERE id = ? AND property_id = ?`).get(req.params.docId, req.params.id) as any;
  if (!doc) return fail(res, 404, 'NOT_FOUND', 'Document not found');
  if (req.user!.role !== 'admin' && req.user!.sub !== doc.owner_id) {
    return fail(res, 403, 'FORBIDDEN', 'Not authorized to access this private document');
  }
  const token = signDocumentToken(doc.id, req.user!.sub, 'private_doc');
  return ok(res, {
    url: `/api/v1/properties/documents/${doc.id}/signed?token=${encodeURIComponent(token)}`,
    expires_in_seconds: 600,
    original_name: doc.original_name,
  });
});

// GET /api/v1/properties/:id — public only when APPROVED and owner KYC VERIFIED
router.get('/:id', optionalAuth, (req, res) => {
  const db = getDb();
  const prop = db.prepare(`SELECT * FROM properties WHERE id = ? AND deleted_at IS NULL`).get(req.params.id) as any;
  if (!prop) return fail(res, 404, 'NOT_FOUND', 'Property listing not found');

  const isOwnerOrAdmin = req.user && (req.user.role === 'admin' || req.user.sub === prop.owner_id);
  if (!isPubliclyVisible(prop, db) && !isOwnerOrAdmin) {
    return fail(res, 403, 'NOT_PUBLISHED', 'This listing is currently not publicly available');
  }
  return ok(res, hydrateProperty(prop, req.user));
});

// PATCH /api/v1/properties/:id (Optimistic locking with version; material edits re-trigger admin approval)
router.patch('/:id', authenticate, requireRole('owner', 'admin'), async (req, res) => {
  const db = getDb();
  const prop = db.prepare(`SELECT * FROM properties WHERE id = ? AND deleted_at IS NULL`).get(req.params.id) as any;
  if (!prop) return fail(res, 404, 'NOT_FOUND', 'Property not found');
  if (req.user!.role !== 'admin' && prop.owner_id !== req.user!.sub) {
    return fail(res, 403, 'FORBIDDEN', 'You can only edit your own listings');
  }

  const clientVersion = req.body.version !== undefined ? Number(req.body.version) : prop.version;
  if (clientVersion !== prop.version) {
    return fail(res, 409, 'VERSION_CONFLICT', 'This listing was updated elsewhere. Please refresh and try again.');
  }

  const patchSchema = propertySchema.partial();
  const parsed = patchSchema.safeParse(req.body);
  if (!parsed.success) {
    return fail(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid update payload', parsed.error.flatten());
  }
  const d = parsed.data;

  const updates: string[] = [];
  const params: any[] = [];
  const mapField = (k: string, v: any) => {
    updates.push(`${k} = ?`);
    params.push(v);
  };

  Object.entries(d).forEach(([k, v]) => {
    if (v === undefined) return;
    if (k === 'amenities') mapField(k, JSON.stringify(v));
    else if (k === 'meals_included' || k === 'attached_bathroom') mapField(k, v ? 1 : 0);
    else mapField(k, v === '' ? null : v);
  });

  if (updates.length === 0) {
    return ok(res, hydrateProperty(prop, req.user));
  }

  const material = Object.keys(d).some((k) => MATERIAL_FIELDS.has(k));
  updates.push(`version = version + 1`, `updated_at = datetime('now')`);
  params.push(prop.id);
  db.prepare(`UPDATE properties SET ${updates.join(', ')} WHERE id = ?`).run(...params);

  const updated = db.prepare(`SELECT * FROM properties WHERE id = ?`).get(prop.id) as any;
  if (req.user!.role === 'owner' && material) {
    resetApprovalOnMaterialChange(updated, 'material_edit_by_owner');
  }

  const finalProp = db.prepare(`SELECT * FROM properties WHERE id = ?`).get(prop.id) as any;
  if (d.rent !== undefined || d.address !== undefined || d.area_sqft !== undefined || d.locality !== undefined) {
    const est = await predictFairRent({
      property_type: finalProp.property_type,
      locality: finalProp.locality,
      city: finalProp.city,
      bhk: finalProp.bhk,
      area_sqft: finalProp.area_sqft,
      furnishing: finalProp.furnishing,
      amenities: safeJsonParse<string[]>(finalProp.amenities, []),
      sharing_type: finalProp.sharing_type,
      meals_included: Boolean(finalProp.meals_included),
      asking_rent: finalProp.rent,
    });
    saveRentEstimate(finalProp.id, est, { updated_on_edit: true, rent: finalProp.rent });
    calculateAndSaveTrustScore(finalProp.id, 'material_edit');
  }

  return ok(res, hydrateProperty(finalProp, req.user));
});

// DELETE /api/v1/properties/:id (Soft delete)
router.delete('/:id', authenticate, requireRole('owner', 'admin'), (req, res) => {
  const db = getDb();
  const prop = db.prepare(`SELECT * FROM properties WHERE id = ? AND deleted_at IS NULL`).get(req.params.id) as any;
  if (!prop) return fail(res, 404, 'NOT_FOUND', 'Property not found');
  if (req.user!.role !== 'admin' && prop.owner_id !== req.user!.sub) {
    return fail(res, 403, 'FORBIDDEN', 'You can only delete your own listings');
  }
  db.prepare(`UPDATE properties SET deleted_at = datetime('now'), status = 'UNPUBLISHED' WHERE id = ?`).run(prop.id);
  writeAuditLog({ actorId: req.user!.sub, actorRole: req.user!.role, action: 'PROPERTY_DELETED', entityType: 'property', entityId: prop.id, ipAddress: req.ip });
  return ok(res, { deleted: true, id: prop.id });
});

// POST /api/v1/properties/:id/images
router.post('/:id/images', authenticate, requireRole('owner', 'admin'), uploadRateLimiter, (req, res) => {
  const db = getDb();
  const prop = db.prepare(`SELECT * FROM properties WHERE id = ? AND deleted_at IS NULL`).get(req.params.id) as any;
  if (!prop) return fail(res, 404, 'NOT_FOUND', 'Property not found');
  if (req.user!.role !== 'admin' && prop.owner_id !== req.user!.sub) {
    return fail(res, 403, 'FORBIDDEN', 'Not authorized to upload images for this listing');
  }

  uploadImages.array('images', 10)(req, res, (err) => {
    if (err) return fail(res, 400, 'UPLOAD_ERROR', err.message || 'Image upload failed');
    const files = (req.files || []) as Express.Multer.File[];
    if (files.length === 0) {
      return fail(res, 400, 'NO_FILES', 'Please select at least one image file to upload');
    }

    const roomLabel = String(req.body.room_label || 'Room View').slice(0, 60);
    const caption = String(req.body.caption || '').slice(0, 160);
    const existingCount = (db.prepare(`SELECT COUNT(*) as cnt FROM property_images WHERE property_id = ?`).get(prop.id) as { cnt: number }).cnt;

    const inserted: any[] = [];
    const stmt = db.prepare(`
      INSERT INTO property_images (id, property_id, object_key, url, caption, room_label, sort_order, is_cover, phash, size_bytes, mime_type)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    files.forEach((f, idx) => {
      const id = uuidv4();
      const url = `/uploads/public/${f.filename}`;
      const buf = fs.readFileSync(f.path);
      let hashHex = '';
      const step = Math.max(1, Math.floor(buf.length / 16));
      for (let i = 0; i < 16; i++) {
        hashHex += (buf[i * step] % 16).toString(16);
      }
      const isCover = existingCount === 0 && idx === 0 ? 1 : 0;
      stmt.run(id, prop.id, f.filename, url, caption || f.originalname, roomLabel, existingCount + idx, isCover, hashHex, f.size, f.mimetype);
      inserted.push({ id, url, room_label: roomLabel, caption: caption || f.originalname, is_cover: isCover });
    });

    const allImgs = db.prepare(`SELECT url, room_label, caption FROM property_images WHERE property_id = ? ORDER BY sort_order ASC`).all(prop.id) as any[];
    const tourRooms = allImgs.map((i) => ({ label: i.room_label || 'Room', image_url: i.url, caption: i.caption || '' }));
    db.prepare(`UPDATE properties SET virtual_tour_rooms = ?, updated_at = datetime('now') WHERE id = ?`)
      .run(JSON.stringify(tourRooms), prop.id);

    const fresh = db.prepare(`SELECT * FROM properties WHERE id = ?`).get(prop.id);
    if (req.user!.role === 'owner') resetApprovalOnMaterialChange(fresh, 'images_uploaded_on_approved_listing');
    calculateAndSaveTrustScore(prop.id, 'images_uploaded');
    return ok(res, { uploaded: inserted, total_images: allImgs.length }, 201);
  });
});

// DELETE /api/v1/properties/:id/images/:imageId
router.delete('/:id/images/:imageId', authenticate, requireRole('owner', 'admin'), (req, res) => {
  const db = getDb();
  const prop = db.prepare(`SELECT * FROM properties WHERE id = ?`).get(req.params.id) as any;
  if (!prop) return fail(res, 404, 'NOT_FOUND', 'Property not found');
  if (req.user!.role !== 'admin' && prop.owner_id !== req.user!.sub) {
    return fail(res, 403, 'FORBIDDEN', 'Not authorized');
  }
  db.prepare(`DELETE FROM property_images WHERE id = ? AND property_id = ?`).run(req.params.imageId, prop.id);
  const allImgs = db.prepare(`SELECT url, room_label, caption FROM property_images WHERE property_id = ? ORDER BY sort_order ASC`).all(prop.id) as any[];
  const tourRooms = allImgs.map((i) => ({ label: i.room_label || 'Room', image_url: i.url, caption: i.caption || '' }));
  db.prepare(`UPDATE properties SET virtual_tour_rooms = ? WHERE id = ?`).run(JSON.stringify(tourRooms), prop.id);
  if (req.user!.role === 'owner') resetApprovalOnMaterialChange(prop, 'image_deleted_on_approved_listing');
  return ok(res, { deleted: true });
});

// POST /api/v1/properties/:id/ownership-documents
router.post('/:id/ownership-documents', authenticate, requireRole('owner'), uploadRateLimiter, (req, res) => {
  const db = getDb();
  const prop = db.prepare(`SELECT * FROM properties WHERE id = ? AND owner_id = ? AND deleted_at IS NULL`).get(req.params.id, req.user!.sub) as any;
  if (!prop) return fail(res, 404, 'NOT_FOUND', 'Property not found or not owned by you');

  uploadDoc.single('document')(req, res, (err) => {
    if (err) return fail(res, 400, 'UPLOAD_ERROR', err.message || 'Document upload failed');
    const file = req.file;
    if (!file) return fail(res, 400, 'NO_FILE', 'Please attach an ownership proof document (PDF/JPG/PNG/TXT).');
    if (!magicBytesMatch(file.path, file.mimetype)) {
      fs.unlinkSync(file.path);
      return fail(res, 400, 'INVALID_FILE_CONTENT', 'File content does not match its declared type');
    }

    const docType = (DOC_TYPES as readonly string[]).includes(req.body.doc_type) ? req.body.doc_type : 'tax_receipt';
    const docId = uuidv4();
    db.transaction(() => {
      db.prepare(`
        INSERT INTO property_documents (id, property_id, owner_id, doc_type, object_key, original_name, mime_type, size_bytes, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')
      `).run(docId, prop.id, req.user!.sub, docType, file.filename, path.basename(file.originalname), file.mimetype, file.size);

      db.prepare(`
        INSERT INTO ownership_verifications (id, property_id, owner_id, document_id, status)
        VALUES (?, ?, ?, ?, 'PENDING')
      `).run(uuidv4(), prop.id, req.user!.sub, docId);
    })();

    const fresh = db.prepare(`SELECT * FROM properties WHERE id = ?`).get(prop.id);
    resetApprovalOnMaterialChange(fresh, 'ownership_doc_changed_on_approved_listing');
    calculateAndSaveTrustScore(prop.id, 'ownership_doc_uploaded');
    writeAuditLog({
      actorId: req.user!.sub,
      actorRole: 'owner',
      action: 'OWNERSHIP_DOC_UPLOADED',
      entityType: 'property_document',
      entityId: docId,
      ipAddress: req.ip,
    });

    return ok(res, { id: docId, doc_type: docType, original_name: path.basename(file.originalname), status: 'PENDING' }, 201);
  });
});

// POST /api/v1/properties/:id/submit — submits for ADMIN review ONLY; never auto-publishes.
router.post('/:id/submit', authenticate, requireRole('owner'), requireContactVerified, requireVerifiedOwner, async (req, res) => {
  const db = getDb();
  const prop = db.prepare(`SELECT * FROM properties WHERE id = ? AND owner_id = ? AND deleted_at IS NULL`).get(req.params.id, req.user!.sub) as any;
  if (!prop) return fail(res, 404, 'NOT_FOUND', 'Property not found');

  const imageCount = (db.prepare(`SELECT COUNT(*) as c FROM property_images WHERE property_id = ?`).get(prop.id) as any).c;
  const docCount = (db.prepare(`SELECT COUNT(*) as c FROM property_documents WHERE property_id = ?`).get(prop.id) as any).c;
  if (imageCount < 1) return fail(res, 400, 'MISSING_IMAGES', 'Upload at least one property photo before submitting for verification');
  if (docCount < 1) return fail(res, 400, 'MISSING_OWNERSHIP_DOC', 'Upload an ownership proof or authorization letter before submitting');

  const dupResult = await runDuplicateCheck(prop.id);
  const rentResult = await predictFairRent({
    property_type: prop.property_type,
    locality: prop.locality,
    city: prop.city,
    bhk: prop.bhk,
    area_sqft: prop.area_sqft,
    furnishing: prop.furnishing,
    amenities: safeJsonParse<string[]>(prop.amenities, []),
    sharing_type: prop.sharing_type,
    meals_included: Boolean(prop.meals_included),
    asking_rent: prop.rent,
  });
  saveRentEstimate(prop.id, rentResult, { submitted: true });

  const nextStatus = 'PENDING_VERIFICATION';
  db.prepare(`
    UPDATE properties SET status = ?, last_confirmed_at = datetime('now'), version = version + 1, updated_at = datetime('now')
    WHERE id = ?
  `).run(nextStatus, prop.id);
  ensureVerificationRecord(prop.id, prop.owner_id, 'PENDING_VERIFICATION');

  const trust = calculateAndSaveTrustScore(prop.id, 'listing_submitted');
  createNotification(
    req.user!.sub,
    'Listing Submitted for Administrator Review',
    `"${prop.title}" will only become public after an administrator approves it.${dupResult?.status === 'possible_duplicate' || dupResult?.status === 'confirmed_duplicate' ? ' Duplicate screening flagged this listing for extra review.' : ''}`,
    'info',
    '/owner/dashboard'
  );
  return ok(res, {
    status: nextStatus,
    message: 'Submitted for admin verification. Only an administrator can approve this listing.',
    duplicate_check: dupResult,
    rent_estimate: rentResult,
    trust,
  });
});

// POST /api/v1/properties/:id/availability — never re-approves an unapproved listing.
router.post('/:id/availability', authenticate, requireRole('owner'), (req, res) => {
  const schema = z.object({
    response: z.enum(['still_available', 'rented', 'unpublish']),
    notes: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return fail(res, 400, 'VALIDATION_ERROR', 'Choose still_available, rented, or unpublish');

  const db = getDb();
  const prop = db.prepare(`SELECT * FROM properties WHERE id = ? AND owner_id = ? AND deleted_at IS NULL`).get(req.params.id, req.user!.sub) as any;
  if (!prop) return fail(res, 404, 'NOT_FOUND', 'Property not found');
  if (parsed.data.response === 'still_available' && !isPublicStatus(prop.status)) {
    return fail(res, 409, 'NOT_APPROVED', 'Only admin-approved listings can be confirmed as available');
  }

  const nextStatus =
    parsed.data.response === 'still_available'
      ? 'APPROVED'
      : parsed.data.response === 'rented'
        ? 'RENTED'
        : 'UNPUBLISHED';

  db.prepare(`
    INSERT INTO availability_checks (id, property_id, owner_id, response, due_at, responded_at, notes)
    VALUES (?, ?, ?, ?, datetime('now', '+7 days'), datetime('now'), ?)
  `).run(uuidv4(), prop.id, req.user!.sub, parsed.data.response, parsed.data.notes || null);

  db.prepare(`
    UPDATE properties SET status = ?, last_confirmed_at = datetime('now'), missed_confirmations = 0, updated_at = datetime('now')
    WHERE id = ?
  `).run(nextStatus, prop.id);

  const trust = calculateAndSaveTrustScore(prop.id, `availability_${parsed.data.response}`);
  return ok(res, { status: nextStatus, trust });
});

// GET /api/v1/properties/:id/trust-score
router.get('/:id/trust-score', (req, res) => {
  const db = getDb();
  const prop = db.prepare(`SELECT owner_id, status, deleted_at FROM properties WHERE id = ?`).get(req.params.id) as any;
  if (!prop || (prop.status !== 'APPROVED' && (!req.user || (req.user.role !== 'admin' && req.user.sub !== prop.owner_id)))) {
    return fail(res, 404, 'NOT_FOUND', 'Trust score not found');
  }
  const trust = db.prepare(`SELECT * FROM trust_scores WHERE property_id = ?`).get(req.params.id) as any;
  if (!trust) return fail(res, 404, 'NOT_FOUND', 'Trust score not found');
  const history = db.prepare(`SELECT id, score, trigger_event, created_at FROM trust_score_history WHERE property_id = ? ORDER BY created_at DESC LIMIT 15`).all(req.params.id);
  return ok(res, {
    property_id: req.params.id,
    score: trust.score,
    explanation: trust.explanation,
    factors: safeJsonParse<any[]>(trust.factors_json, []),
    updated_at: trust.updated_at,
    history,
  });
});

// GET /api/v1/properties/:id/rent-estimate
router.get('/:id/rent-estimate', (req, res) => {
  const db = getDb();
  const prop = db.prepare(`SELECT owner_id, status FROM properties WHERE id = ?`).get(req.params.id) as any;
  if (!prop || (prop.status !== 'APPROVED' && (!req.user || (req.user.role !== 'admin' && req.user.sub !== prop.owner_id)))) {
    return fail(res, 404, 'NOT_FOUND', 'Rent estimate not found');
  }
  const est = db.prepare(`SELECT * FROM rent_estimates WHERE property_id = ? ORDER BY created_at DESC LIMIT 1`).get(req.params.id) as any;
  if (!est) return fail(res, 404, 'NOT_FOUND', 'Rent estimate not found');
  return ok(res, est);
});

// GET /api/v1/properties/:id/qr (PNG or SVG)
router.get('/:id/qr', optionalAuth, async (req, res) => {
  const db = getDb();
  const prop = db.prepare(`SELECT id, title, public_token, status, owner_id FROM properties WHERE id = ? AND deleted_at IS NULL`).get(req.params.id) as any;
  if (!prop) return fail(res, 404, 'NOT_FOUND', 'Property not found');
  if (!isPublicStatus(prop.status) && (!req.user || (req.user.role !== 'admin' && req.user.sub !== prop.owner_id))) {
    return fail(res, 403, 'NOT_APPROVED', 'QR codes are available only for approved listings');
  }
  if (!isPublicStatus(prop.status)) {
    return fail(res, 403, 'NOT_APPROVED', 'QR codes are generated after administrator approval');
  }

  const qr = ensureQrForProperty(prop.id);
  const format = String(req.query.format || 'json').toLowerCase();
  if (format === 'png') {
    const buf = await generateQrPngBuffer(qr.target_url);
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Disposition', `attachment; filename="rentplus-qr-${qr.public_token}.png"`);
    return res.send(buf);
  }
  if (format === 'svg') {
    const svg = await generateQrSvgString(qr.target_url);
    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('Content-Disposition', `attachment; filename="rentplus-qr-${qr.public_token}.svg"`);
    return res.send(svg);
  }
  const svgInline = await generateQrSvgString(qr.target_url);
  return ok(res, { ...qr, svg: svgInline, title: prop.title });
});

export default router;
