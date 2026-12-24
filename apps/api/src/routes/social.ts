import { Router } from 'express';
import { z } from 'zod';
import { v4 as uuidv4 } from 'uuid';
import rateLimit from 'express-rate-limit';
import { authenticate, optionalAuth, requireRole } from '../middleware/auth.js';
import { getDb } from '../db/database.js';
import { buildGoogleMapsLinks, fail, ok, safeJsonParse } from '../utils/response.js';
import { createNotification } from '../utils/audit.js';
import { handleCopilotQuery } from '../modules/copilot.js';

const router = Router();

const reportLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { success: false, data: null, error: { code: 'RATE_LIMITED', message: 'Too many reports submitted. Please try later.' } },
});

/** Tenants may only interact with admin-approved listings of KYC-verified, active owners. */
function approvedProperty(db: ReturnType<typeof getDb>, propertyId: string | string[]) {
  return db.prepare(`
    SELECT p.* FROM properties p
    JOIN users u ON u.id = p.owner_id
    LEFT JOIN owner_profiles op ON op.user_id = p.owner_id
    WHERE p.id = ? AND p.deleted_at IS NULL AND p.status = 'APPROVED'
      AND u.status = 'active' AND u.deleted_at IS NULL AND op.kyc_status = 'VERIFIED'
  `).get(String(propertyId)) as any;
}

// ==================== PUBLIC QR PAGE ====================
// GET /api/v1/p/:publicToken
router.get('/p/:publicToken', optionalAuth, (req, res) => {
  const db = getDb();
  const qr = db.prepare(`SELECT * FROM qr_codes WHERE public_token = ?`).get(req.params.publicToken) as any;
  if (!qr) return fail(res, 404, 'QR_NOT_FOUND', 'This QR code is invalid or no longer active.');

  db.prepare(`UPDATE qr_codes SET scan_count = scan_count + 1 WHERE id = ?`).run(qr.id);
  const prop = db.prepare(`SELECT * FROM properties WHERE id = ? AND deleted_at IS NULL`).get(qr.property_id) as any;
  const ownerCheck = prop
    ? db.prepare(`SELECT op.kyc_status, u.status FROM users u LEFT JOIN owner_profiles op ON op.user_id = u.id WHERE u.id = ?`).get(prop.owner_id) as any
    : null;
  if (!prop || prop.status !== 'APPROVED' || ownerCheck?.kyc_status !== 'VERIFIED' || ownerCheck?.status !== 'active') {
    return fail(res, 404, 'NOT_AVAILABLE', 'This property listing is no longer available or has not been approved.');
  }

  const trust = db.prepare(`SELECT score, explanation FROM trust_scores WHERE property_id = ?`).get(prop.id) as any;
  const cover = db.prepare(`SELECT url FROM property_images WHERE property_id = ? ORDER BY is_cover DESC, sort_order ASC LIMIT 1`).get(prop.id) as any;
  const owner = db.prepare(`SELECT u.name, op.kyc_status FROM users u LEFT JOIN owner_profiles op ON op.user_id = u.id WHERE u.id = ?`).get(prop.owner_id) as any;
  const rentEst = db.prepare(`SELECT predicted_rent, range_low, range_high, label FROM rent_estimates WHERE property_id = ? ORDER BY created_at DESC LIMIT 1`).get(prop.id) as any;

  return ok(res, {
    id: prop.id,
    title: prop.title,
    property_type: prop.property_type,
    status: prop.status,
    available: prop.status === 'APPROVED',
    rent: prop.rent,
    deposit: prop.deposit,
    locality: prop.locality,
    city: prop.city,
    address: prop.address,
    bhk: prop.bhk,
    lat: prop.lat,
    lng: prop.lng,
    last_confirmed_at: prop.last_confirmed_at,
    avg_rating: prop.avg_rating,
    review_count: prop.review_count,
    cover_url: cover?.url || null,
    trust_score: trust?.score ?? 0,
    trust_explanation: trust?.explanation || '',
    owner_name: owner?.name || 'Owner',
    owner_verified: owner?.kyc_status === 'VERIFIED',
    rent_estimate: rentEst || null,
    scan_count: qr.scan_count + 1,
    public_token: qr.public_token,
    ...buildGoogleMapsLinks(prop.lat, prop.lng, prop.address),
  });
});

// ==================== SHORTLISTS ====================
router.get('/shortlists', authenticate, (req, res) => {
  const db = getDb();
  const rows = db.prepare(`
    SELECT s.id as shortlist_id, s.created_at as shortlisted_at,
           p.*, ts.score as trust_score, re.label as rent_label,
           op.kyc_status,
           (SELECT url FROM property_images WHERE property_id = p.id ORDER BY is_cover DESC, sort_order ASC LIMIT 1) as cover_url
    FROM shortlists s
    JOIN properties p ON p.id = s.property_id
    LEFT JOIN trust_scores ts ON ts.property_id = p.id
    LEFT JOIN owner_profiles op ON op.user_id = p.owner_id
    LEFT JOIN rent_estimates re ON re.id = (SELECT id FROM rent_estimates WHERE property_id = p.id ORDER BY created_at DESC LIMIT 1)
    WHERE s.tenant_id = ? AND p.deleted_at IS NULL AND p.status = 'APPROVED'
    ORDER BY s.created_at DESC
  `).all(req.user!.sub) as any[];

  return ok(res, rows.map((r) => ({
    ...r,
    amenities: safeJsonParse<string[]>(r.amenities, []),
    owner_verified: r.kyc_status === 'VERIFIED',
    meals_included: Boolean(r.meals_included),
    ...buildGoogleMapsLinks(r.lat, r.lng, r.address),
  })));
});

router.post('/shortlists', authenticate, (req, res) => {
  const { property_id } = req.body || {};
  if (!property_id) return fail(res, 400, 'VALIDATION_ERROR', 'property_id is required');
  const db = getDb();
  const prop = approvedProperty(db, String(property_id));
  if (!prop) return fail(res, 404, 'NOT_APPROVED', 'Only admin-approved listings can be shortlisted');
  db.prepare(`INSERT OR IGNORE INTO shortlists (id, tenant_id, property_id) VALUES (?, ?, ?)`).run(uuidv4(), req.user!.sub, property_id);
  return ok(res, { shortlisted: true, property_id }, 201);
});

router.delete('/shortlists/:propertyId', authenticate, (req, res) => {
  const db = getDb();
  db.prepare(`DELETE FROM shortlists WHERE tenant_id = ? AND property_id = ?`).run(req.user!.sub, req.params.propertyId);
  return ok(res, { shortlisted: false, property_id: req.params.propertyId });
});

// ==================== ENQUIRIES ====================
router.post('/properties/:id/enquiries', authenticate, (req, res) => {
  const schema = z.object({
    message: z.string().min(5, 'Please write a brief enquiry message').max(1000),
    preferred_contact_time: z.string().max(100).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return fail(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid enquiry');

  const db = getDb();
  const prop = approvedProperty(db, req.params.id);
  if (!prop) return fail(res, 404, 'NOT_APPROVED', 'You can only contact owners of admin-approved listings');

  const id = uuidv4();
  db.prepare(`
    INSERT INTO enquiries (id, property_id, tenant_id, owner_id, message, preferred_contact_time, status)
    VALUES (?, ?, ?, ?, ?, ?, 'new')
  `).run(id, prop.id, req.user!.sub, prop.owner_id, parsed.data.message, parsed.data.preferred_contact_time || 'Anytime');

  createNotification(prop.owner_id, 'New Enquiry Received', `${req.user!.name} enquired about "${prop.title}".`, 'info', '/owner/dashboard');
  return ok(res, { id, status: 'new', contact_revealed: true }, 201);
});

router.get('/enquiries', authenticate, (req, res) => {
  const db = getDb();
  const field = req.user!.role === 'owner' ? 'e.owner_id' : 'e.tenant_id';
  const rows = db.prepare(`
    SELECT e.*, p.title as property_title, p.locality, p.rent,
           t.name as tenant_name, t.mobile as tenant_mobile, t.email as tenant_email,
           o.name as owner_name
    FROM enquiries e
    JOIN properties p ON p.id = e.property_id
    JOIN users t ON t.id = e.tenant_id
    JOIN users o ON o.id = e.owner_id
    WHERE ${field} = ?
    ORDER BY e.created_at DESC
  `).all(req.user!.sub);
  return ok(res, rows);
});

router.patch('/enquiries/:id', authenticate, requireRole('owner', 'admin'), (req, res) => {
  const schema = z.object({ status: z.enum(['read', 'responded']) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return fail(res, 400, 'VALIDATION_ERROR', 'Invalid enquiry status');
  const db = getDb();
  const info = db.prepare(`UPDATE enquiries SET status = ?, updated_at = datetime('now') WHERE id = ? AND owner_id = ?`).run(parsed.data.status, req.params.id, req.user!.sub);
  if (info.changes === 0) return fail(res, 404, 'NOT_FOUND', 'Enquiry not found');
  return ok(res, { id: req.params.id, status: parsed.data.status });
});

// ==================== REPORTS ====================
router.post('/properties/:id/reports', authenticate, reportLimiter, (req, res) => {
  const schema = z.object({
    reason: z.enum(['fake', 'already_rented', 'wrong_details', 'broker', 'other']),
    notes: z.string().max(1000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return fail(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Select a valid report reason');

  const db = getDb();
  const prop = approvedProperty(db, req.params.id);
  if (!prop) return fail(res, 404, 'NOT_APPROVED', 'Only admin-approved listings can be reported');

  const existing = db.prepare(`
    SELECT id FROM property_reports WHERE property_id = ? AND reporter_id = ? AND status IN ('open', 'needs_info')
  `).get(prop.id, req.user!.sub);
  if (existing) {
    return fail(res, 409, 'DUPLICATE_REPORT', 'You already have an active report open for this listing.');
  }

  const id = uuidv4();
  db.prepare(`
    INSERT INTO property_reports (id, property_id, reporter_id, reason, notes, status)
    VALUES (?, ?, ?, ?, ?, 'open')
  `).run(id, prop.id, req.user!.sub, parsed.data.reason, parsed.data.notes || null);

  return ok(res, { id, status: 'open', message: 'Report submitted to RentPlus moderation team.' }, 201);
});

// ==================== RATINGS & REVIEWS ====================
router.get('/properties/:id/ratings', (req, res) => {
  const db = getDb();
  const reviews = db.prepare(`
    SELECT r.*, u.name as user_name, u.role as user_role
    FROM property_ratings r
    JOIN users u ON u.id = r.user_id
    WHERE r.property_id = ?
    ORDER BY r.created_at DESC
  `).all(req.params.id) as any[];

  const breakdown: Record<number, number> = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  let sum = 0;
  for (const r of reviews) {
    breakdown[r.rating] = (breakdown[r.rating] || 0) + 1;
    sum += r.rating;
  }
  const avg = reviews.length ? Number((sum / reviews.length).toFixed(1)) : 0;
  return ok(res, { average: avg, count: reviews.length, breakdown, reviews });
});

router.post('/properties/:id/ratings', authenticate, (req, res) => {
  const schema = z.object({
    rating: z.coerce.number().int().min(1).max(5),
    title: z.string().max(120).optional(),
    review_text: z.string().min(5, 'Please write a short review (at least 5 characters)').max(1500),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return fail(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid review');

  const db = getDb();
  const prop = approvedProperty(db, req.params.id);
  if (!prop) return fail(res, 404, 'NOT_APPROVED', 'Only admin-approved listings support this action');

  const id = uuidv4();
  db.prepare(`
    INSERT INTO property_ratings (id, property_id, user_id, rating, title, review_text)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(property_id, user_id) DO UPDATE SET
      rating = excluded.rating,
      title = excluded.title,
      review_text = excluded.review_text,
      updated_at = datetime('now')
  `).run(id, prop.id, req.user!.sub, parsed.data.rating, parsed.data.title || null, parsed.data.review_text.trim());

  const stats = db.prepare(`SELECT ROUND(AVG(rating), 1) as avg_r, COUNT(*) as cnt FROM property_ratings WHERE property_id = ?`).get(prop.id) as any;
  db.prepare(`UPDATE properties SET avg_rating = ?, review_count = ? WHERE id = ?`).run(stats.avg_r || 0, stats.cnt || 0, prop.id);

  if (prop.owner_id !== req.user!.sub) {
    createNotification(prop.owner_id, 'New Property Rating', `${req.user!.name} rated "${prop.title}" ${parsed.data.rating}/5 stars.`, 'info', `/properties/${prop.id}`);
  }
  return ok(res, { average: stats.avg_r, count: stats.cnt }, 201);
});

router.patch('/ratings/:ratingId/reply', authenticate, requireRole('owner', 'admin'), (req, res) => {
  const schema = z.object({ reply: z.string().min(2).max(800) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return fail(res, 400, 'VALIDATION_ERROR', 'Reply cannot be empty');
  const db = getDb();
  const row = db.prepare(`
    SELECT r.id, p.owner_id FROM property_ratings r JOIN properties p ON p.id = r.property_id WHERE r.id = ?
  `).get(req.params.ratingId) as any;
  if (!row) return fail(res, 404, 'NOT_FOUND', 'Review not found');
  if (req.user!.role !== 'admin' && row.owner_id !== req.user!.sub) return fail(res, 403, 'FORBIDDEN', 'Only the listing owner can reply');

  db.prepare(`UPDATE property_ratings SET owner_reply = ?, replied_at = datetime('now') WHERE id = ?`).run(parsed.data.reply.trim(), req.params.ratingId);
  return ok(res, { updated: true });
});

// ==================== PUBLIC COMMENTS / Q&A ====================
router.get('/properties/:id/comments', (req, res) => {
  const db = getDb();
  const rows = db.prepare(`
    SELECT c.*, u.name as user_name, u.role as user_role
    FROM property_comments c
    JOIN users u ON u.id = c.user_id
    WHERE c.property_id = ? AND c.deleted_at IS NULL
    ORDER BY c.created_at ASC
  `).all(req.params.id) as any[];

  const byParent = new Map<string | null, any[]>();
  for (const r of rows) {
    const key = r.parent_id || null;
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key)!.push({ ...r, replies: [] });
  }
  const roots = byParent.get(null) || [];
  for (const root of roots) {
    root.replies = byParent.get(root.id) || [];
  }
  return ok(res, roots);
});

router.post('/properties/:id/comments', authenticate, (req, res) => {
  const schema = z.object({
    body: z.string().min(2, 'Comment cannot be empty').max(1200),
    parent_id: z.string().nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return fail(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid comment');

  const db = getDb();
  const prop = approvedProperty(db, req.params.id);
  if (!prop) return fail(res, 404, 'NOT_APPROVED', 'Only admin-approved listings support this action');

  const id = uuidv4();
  db.prepare(`
    INSERT INTO property_comments (id, property_id, user_id, parent_id, body)
    VALUES (?, ?, ?, ?, ?)
  `).run(id, prop.id, req.user!.sub, parsed.data.parent_id || null, parsed.data.body.trim());

  if (prop.owner_id !== req.user!.sub) {
    createNotification(prop.owner_id, 'New Comment on Listing', `${req.user!.name} posted a comment on "${prop.title}".`, 'info', `/properties/${prop.id}`);
  }
  const created = db.prepare(`
    SELECT c.*, u.name as user_name, u.role as user_role
    FROM property_comments c JOIN users u ON u.id = c.user_id WHERE c.id = ?
  `).get(id);
  return ok(res, created, 201);
});

router.delete('/comments/:commentId', authenticate, (req, res) => {
  const db = getDb();
  const c = db.prepare(`SELECT * FROM property_comments WHERE id = ?`).get(req.params.commentId) as any;
  if (!c) return fail(res, 404, 'NOT_FOUND', 'Comment not found');
  if (req.user!.role !== 'admin' && c.user_id !== req.user!.sub) return fail(res, 403, 'FORBIDDEN', 'Cannot delete another user comment');
  db.prepare(`UPDATE property_comments SET deleted_at = datetime('now') WHERE id = ?`).run(c.id);
  return ok(res, { deleted: true });
});

// ==================== DIRECT CHAT BOX (Tenant <-> Owner) ====================
router.get('/chat/threads', authenticate, (req, res) => {
  const db = getDb();
  const uid = req.user!.sub;
  const rows = db.prepare(`
    SELECT ct.*,
           p.title as property_title, p.locality, p.rent, p.property_type,
           (SELECT url FROM property_images WHERE property_id = p.id ORDER BY is_cover DESC, sort_order ASC LIMIT 1) as cover_url,
           t.name as tenant_name,
           o.name as owner_name,
           op.kyc_status as owner_kyc_status,
           (SELECT body FROM chat_messages WHERE thread_id = ct.id ORDER BY created_at DESC LIMIT 1) as last_message,
           (SELECT created_at FROM chat_messages WHERE thread_id = ct.id ORDER BY created_at DESC LIMIT 1) as last_msg_time,
           (SELECT COUNT(*) FROM chat_messages WHERE thread_id = ct.id AND sender_id != ? AND is_read = 0) as unread_count
    FROM chat_threads ct
    JOIN properties p ON p.id = ct.property_id
    JOIN users t ON t.id = ct.tenant_id
    JOIN users o ON o.id = ct.owner_id
    LEFT JOIN owner_profiles op ON op.user_id = ct.owner_id
    WHERE ct.tenant_id = ? OR ct.owner_id = ?
    ORDER BY COALESCE(last_msg_time, ct.last_message_at) DESC
  `).all(uid, uid, uid);
  return ok(res, rows);
});

router.post('/chat/threads', authenticate, (req, res) => {
  const schema = z.object({
    property_id: z.string().min(1),
    initial_message: z.string().min(1).max(1500).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return fail(res, 400, 'VALIDATION_ERROR', 'property_id is required');

  const db = getDb();
  const prop = approvedProperty(db, parsed.data.property_id);
  if (!prop) return fail(res, 404, 'NOT_APPROVED', 'Only admin-approved listings support this action');
  if (prop.owner_id === req.user!.sub) {
    return fail(res, 400, 'SELF_CHAT', 'Owners cannot open a tenant chat thread with themselves. Open Messages to reply to tenants.');
  }

  let thread = db.prepare(`
    SELECT * FROM chat_threads WHERE property_id = ? AND tenant_id = ? AND owner_id = ?
  `).get(prop.id, req.user!.sub, prop.owner_id) as any;

  if (!thread) {
    const id = uuidv4();
    db.prepare(`
      INSERT INTO chat_threads (id, property_id, tenant_id, owner_id) VALUES (?, ?, ?, ?)
    `).run(id, prop.id, req.user!.sub, prop.owner_id);
    thread = db.prepare(`SELECT * FROM chat_threads WHERE id = ?`).get(id);
  }

  if (parsed.data.initial_message) {
    db.prepare(`INSERT INTO chat_messages (id, thread_id, sender_id, body) VALUES (?, ?, ?, ?)`)
      .run(uuidv4(), thread.id, req.user!.sub, parsed.data.initial_message.trim());
    db.prepare(`UPDATE chat_threads SET last_message_at = datetime('now') WHERE id = ?`).run(thread.id);
    createNotification(prop.owner_id, 'New Chat Message', `${req.user!.name} messaged you about "${prop.title}".`, 'message', `/messages?thread=${thread.id}`);
  }

  return ok(res, thread, 201);
});

router.get('/chat/threads/:threadId/messages', authenticate, (req, res) => {
  const db = getDb();
  const thread = db.prepare(`SELECT * FROM chat_threads WHERE id = ?`).get(req.params.threadId) as any;
  if (!thread) return fail(res, 404, 'NOT_FOUND', 'Chat thread not found');
  if (thread.tenant_id !== req.user!.sub && thread.owner_id !== req.user!.sub && req.user!.role !== 'admin') {
    return fail(res, 403, 'FORBIDDEN', 'Not authorized to view this conversation');
  }

  db.prepare(`UPDATE chat_messages SET is_read = 1 WHERE thread_id = ? AND sender_id != ?`).run(thread.id, req.user!.sub);
  const messages = db.prepare(`
    SELECT m.*, u.name as sender_name, u.role as sender_role
    FROM chat_messages m
    JOIN users u ON u.id = m.sender_id
    WHERE m.thread_id = ?
    ORDER BY m.created_at ASC
  `).all(thread.id);
  return ok(res, messages);
});

router.post('/chat/threads/:threadId/messages', authenticate, (req, res) => {
  const schema = z.object({ body: z.string().min(1, 'Message cannot be empty').max(2000) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return fail(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Empty message');

  const db = getDb();
  const thread = db.prepare(`SELECT * FROM chat_threads WHERE id = ?`).get(req.params.threadId) as any;
  if (!thread) return fail(res, 404, 'NOT_FOUND', 'Chat thread not found');
  if (thread.tenant_id !== req.user!.sub && thread.owner_id !== req.user!.sub) {
    return fail(res, 403, 'FORBIDDEN', 'Not authorized to send messages in this thread');
  }

  const msgId = uuidv4();
  db.prepare(`INSERT INTO chat_messages (id, thread_id, sender_id, body) VALUES (?, ?, ?, ?)`)
    .run(msgId, thread.id, req.user!.sub, parsed.data.body.trim());
  db.prepare(`UPDATE chat_threads SET last_message_at = datetime('now') WHERE id = ?`).run(thread.id);

  const recipientId = thread.tenant_id === req.user!.sub ? thread.owner_id : thread.tenant_id;
  createNotification(recipientId, 'New Chat Message', `${req.user!.name}: ${parsed.data.body.trim().slice(0, 80)}`, 'message', `/messages?thread=${thread.id}`);

  const msg = db.prepare(`
    SELECT m.*, u.name as sender_name, u.role as sender_role
    FROM chat_messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?
  `).get(msgId);
  return ok(res, msg, 201);
});

// ==================== HOUSE TOUR BOOKINGS ====================
router.post('/properties/:id/tours', authenticate, (req, res) => {
  const schema = z.object({
    tour_type: z.enum(['in_person', 'video_call']),
    scheduled_date: z.string().min(8, 'Pick a valid date'),
    scheduled_slot: z.string().min(3, 'Pick a time slot'),
    notes: z.string().max(600).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return fail(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid tour booking');

  const db = getDb();
  const prop = approvedProperty(db, req.params.id);
  if (!prop) return fail(res, 404, 'NOT_APPROVED', 'Only admin-approved listings support this action');

  const id = uuidv4();
  db.prepare(`
    INSERT INTO tour_bookings (id, property_id, tenant_id, owner_id, tour_type, scheduled_date, scheduled_slot, notes, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')
  `).run(id, prop.id, req.user!.sub, prop.owner_id, parsed.data.tour_type, parsed.data.scheduled_date, parsed.data.scheduled_slot, parsed.data.notes || null);

  createNotification(
    prop.owner_id,
    'New House Tour Request',
    `${req.user!.name} requested a ${parsed.data.tour_type === 'video_call' ? 'video' : 'in-person'} tour for "${prop.title}" on ${parsed.data.scheduled_date}.`,
    'info',
    '/owner/dashboard'
  );

  return ok(res, { id, status: 'pending' }, 201);
});

router.get('/tours', authenticate, (req, res) => {
  const db = getDb();
  const field = req.user!.role === 'owner' ? 'tb.owner_id' : 'tb.tenant_id';
  const whereClause = req.user!.role === 'admin' ? '1=1' : `${field} = ?`;
  const params = req.user!.role === 'admin' ? [] : [req.user!.sub];
  const rows = db.prepare(`
    SELECT tb.*, p.title as property_title, p.locality, p.address, p.lat, p.lng,
           t.name as tenant_name, o.name as owner_name
    FROM tour_bookings tb
    JOIN properties p ON p.id = tb.property_id
    JOIN users t ON t.id = tb.tenant_id
    JOIN users o ON o.id = tb.owner_id
    WHERE ${whereClause}
    ORDER BY tb.created_at DESC
  `).all(...params) as any[];
  return ok(res, rows.map((r) => ({ ...r, ...buildGoogleMapsLinks(r.lat, r.lng, r.address) })));
});

router.patch('/tours/:id', authenticate, (req, res) => {
  const schema = z.object({
    status: z.enum(['confirmed', 'declined', 'completed', 'cancelled']),
    owner_response: z.string().max(400).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return fail(res, 400, 'VALIDATION_ERROR', 'Invalid tour status');

  const db = getDb();
  const tour = db.prepare(`SELECT * FROM tour_bookings WHERE id = ?`).get(req.params.id) as any;
  if (!tour) return fail(res, 404, 'NOT_FOUND', 'Tour booking not found');

  if (parsed.data.status === 'cancelled' && tour.tenant_id !== req.user!.sub && req.user!.role !== 'admin') {
    return fail(res, 403, 'FORBIDDEN', 'Only the tenant can cancel this booking');
  }
  if (parsed.data.status !== 'cancelled' && tour.owner_id !== req.user!.sub && req.user!.role !== 'admin') {
    return fail(res, 403, 'FORBIDDEN', 'Only the owner can confirm or decline this tour');
  }

  db.prepare(`
    UPDATE tour_bookings SET status = ?, owner_response = COALESCE(?, owner_response), updated_at = datetime('now')
    WHERE id = ?
  `).run(parsed.data.status, parsed.data.owner_response || null, tour.id);

  createNotification(
    tour.tenant_id === req.user!.sub ? tour.owner_id : tour.tenant_id,
    `House Tour ${parsed.data.status.toUpperCase()}`,
    parsed.data.owner_response || `Your tour booking status changed to ${parsed.data.status}.`,
    parsed.data.status === 'confirmed' ? 'success' : 'info',
    req.user!.role === 'owner' ? '/tenant/dashboard' : '/owner/dashboard'
  );
  return ok(res, { id: tour.id, status: parsed.data.status });
});

// ==================== COPILOT ====================
router.post('/copilot/chat', optionalAuth, async (req, res) => {
  const schema = z.object({
    message: z.string().min(1, 'Ask me anything about rentals, PGs, hostels, lease or trust scores').max(1000),
    session_id: z.string().optional(),
    property_id: z.string().optional().nullable(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return fail(res, 400, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Empty prompt');

  const result = await handleCopilotQuery({
    message: parsed.data.message,
    sessionId: parsed.data.session_id,
    userId: req.user?.sub || null,
    propertyId: parsed.data.property_id || null,
  });
  return ok(res, result);
});

router.get('/copilot/history/:sessionId', (req, res) => {
  const db = getDb();
  const rows = db.prepare(`
    SELECT id, role, content, metadata_json, created_at FROM copilot_messages
    WHERE session_id = ? ORDER BY created_at ASC LIMIT 50
  `).all(req.params.sessionId) as any[];
  return ok(
    res,
    rows.map((r) => ({ ...r, metadata: safeJsonParse(r.metadata_json, null) }))
  );
});

// ==================== NOTIFICATIONS ====================
router.get('/notifications', authenticate, (req, res) => {
  const db = getDb();
  const rows = db.prepare(`
    SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 40
  `).all(req.user!.sub) as any[];
  const unread = rows.filter((r) => !r.is_read).length;
  return ok(res, { items: rows.map((r) => ({ ...r, is_read: Boolean(r.is_read) })), unread_count: unread });
});

router.patch('/notifications/:id/read', authenticate, (req, res) => {
  const db = getDb();
  db.prepare(`UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?`).run(req.params.id, req.user!.sub);
  return ok(res, { read: true });
});

router.post('/notifications/read-all', authenticate, (req, res) => {
  const db = getDb();
  db.prepare(`UPDATE notifications SET is_read = 1 WHERE user_id = ?`).run(req.user!.sub);
  return ok(res, { all_read: true });
});

export default router;
