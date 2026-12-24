import { Router } from 'express';
import { getDb } from '../db/database.js';
import { buildGoogleMapsLinks, haversineDistanceMeters, ok, safeJsonParse } from '../utils/response.js';

const router = Router();

// GET /api/v1/search/properties
router.get('/properties', (req, res) => {
  const db = getDb();
  const q = String(req.query.q || '').trim().toLowerCase();
  const locality = String(req.query.locality || '').trim().toLowerCase();
  const city = String(req.query.city || '').trim().toLowerCase();
  const propertyType = String(req.query.type || '').trim().toLowerCase();
  const listingMode = String(req.query.listingMode || '').trim().toLowerCase();
  const furnishing = String(req.query.furnishing || '').trim().toLowerCase();
  const sharingType = String(req.query.sharingType || '').trim().toLowerCase();
  const genderPref = String(req.query.gender || '').trim().toLowerCase();
  const mealsIncluded = req.query.meals === 'true' || req.query.meals === '1';
  const verifiedOnly = req.query.verifiedOnly === 'true' || req.query.verifiedOnly === '1';
  const minRent = req.query.minRent ? Number(req.query.minRent) : null;
  const maxRent = req.query.maxRent ? Number(req.query.maxRent) : null;
  const bhk = req.query.bhk ? Number(req.query.bhk) : null;
  const minTrust = req.query.minTrust ? Number(req.query.minTrust) : null;
  const amenitiesFilter = String(req.query.amenities || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const sort = String(req.query.sort || 'trust_desc');
  const lat = req.query.lat ? Number(req.query.lat) : null;
  const lng = req.query.lng ? Number(req.query.lng) : null;
  const radiusKm = req.query.radiusKm ? Number(req.query.radiusKm) : null;
  const page = Math.max(1, Number(req.query.page || 1));
  const limit = Math.min(50, Math.max(1, Number(req.query.limit || 24)));

  // Public search NEVER returns anything except admin-approved listings of KYC-verified, active owners.
  const where: string[] = [
    `p.status = 'APPROVED'`,
    `p.deleted_at IS NULL`,
    `op.kyc_status = 'VERIFIED'`,
    `u.status = 'active' AND u.deleted_at IS NULL`,
  ];
  const params: any[] = [];

  if (q) {
    where.push(`(LOWER(p.title) LIKE ? OR LOWER(p.description) LIKE ? OR LOWER(p.locality) LIKE ? OR LOWER(p.address) LIKE ? OR LOWER(p.property_type) LIKE ?)`);
    const pattern = `%${q}%`;
    params.push(pattern, pattern, pattern, pattern, pattern);
  }
  if (locality) {
    where.push(`LOWER(p.locality) LIKE ?`);
    params.push(`%${locality}%`);
  }
  if (city) {
    where.push(`LOWER(p.city) LIKE ?`);
    params.push(`%${city}%`);
  }
  if (propertyType && propertyType !== 'all') {
    const types = propertyType.split(',').map((t) => t.trim()).filter(Boolean);
    where.push(`p.property_type IN (${types.map(() => '?').join(',')})`);
    params.push(...types);
  }
  if (listingMode && listingMode !== 'all') {
    where.push(`p.listing_mode = ?`);
    params.push(listingMode);
  }
  if (furnishing && furnishing !== 'all') {
    where.push(`p.furnishing = ?`);
    params.push(furnishing);
  }
  if (sharingType && sharingType !== 'all') {
    where.push(`p.sharing_type = ?`);
    params.push(sharingType);
  }
  if (genderPref && genderPref !== 'all') {
    where.push(`(p.gender_preference = ? OR p.gender_preference = 'any')`);
    params.push(genderPref);
  }
  if (mealsIncluded) {
    where.push(`p.meals_included = 1`);
  }
  if (verifiedOnly) {
    where.push(`op.kyc_status = 'VERIFIED'`);
  }
  if (minRent !== null && !Number.isNaN(minRent)) {
    where.push(`p.rent >= ?`);
    params.push(minRent);
  }
  if (maxRent !== null && !Number.isNaN(maxRent)) {
    where.push(`p.rent <= ?`);
    params.push(maxRent);
  }
  if (bhk !== null && !Number.isNaN(bhk) && bhk > 0) {
    where.push(`p.bhk = ?`);
    params.push(bhk);
  }
  if (minTrust !== null && !Number.isNaN(minTrust)) {
    where.push(`COALESCE(ts.score, 0) >= ?`);
    params.push(minTrust);
  }

  let rows = db.prepare(`
    SELECT p.*,
           u.name as owner_name,
           op.ekyc_status as owner_ekyc_status,
           op.kyc_status as owner_kyc_status,
           ts.score as trust_score,
           ts.explanation as trust_explanation,
           re.predicted_rent, re.range_low, re.range_high, re.label as rent_label,
           (SELECT url FROM property_images WHERE property_id = p.id ORDER BY is_cover DESC, sort_order ASC LIMIT 1) as cover_url,
           (SELECT COUNT(*) FROM property_images WHERE property_id = p.id) as image_count
    FROM properties p
    JOIN users u ON u.id = p.owner_id
    LEFT JOIN owner_profiles op ON op.user_id = p.owner_id
    LEFT JOIN trust_scores ts ON ts.property_id = p.id
    LEFT JOIN rent_estimates re ON re.id = (
      SELECT id FROM rent_estimates WHERE property_id = p.id ORDER BY created_at DESC LIMIT 1
    )
    WHERE ${where.join(' AND ')}
  `).all(...params) as any[];

  // Parse JSON fields, add Google Maps links, filter amenities & radius
  rows = rows
    .map((r) => {
      const amenities = safeJsonParse<string[]>(r.amenities, []);
      const virtual_tour_rooms = safeJsonParse<any[]>(r.virtual_tour_rooms, []);
      const distance_m =
        lat !== null && lng !== null && !Number.isNaN(lat) && !Number.isNaN(lng)
          ? haversineDistanceMeters(lat, lng, r.lat, r.lng)
          : null;
      return {
        ...r,
        amenities,
        virtual_tour_rooms,
        meals_included: Boolean(r.meals_included),
        attached_bathroom: Boolean(r.attached_bathroom),
        owner_verified: r.owner_kyc_status === 'VERIFIED',
        distance_m,
        ...buildGoogleMapsLinks(r.lat, r.lng, r.address),
      };
    })
    .filter((r) => {
      if (amenitiesFilter.length > 0) {
        const lowerAmenities = r.amenities.map((a: string) => a.toLowerCase());
        if (!amenitiesFilter.every((af) => lowerAmenities.some((la: string) => la.includes(af)))) {
          return false;
        }
      }
      if (radiusKm !== null && !Number.isNaN(radiusKm) && r.distance_m !== null) {
        if (r.distance_m > radiusKm * 1000) return false;
      }
      return true;
    });

  // Sort
  if (sort === 'price_asc') rows.sort((a, b) => a.rent - b.rent);
  else if (sort === 'price_desc') rows.sort((a, b) => b.rent - a.rent);
  else if (sort === 'rating_desc') rows.sort((a, b) => (b.avg_rating || 0) - (a.avg_rating || 0));
  else if (sort === 'newest') rows.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  else if (sort === 'distance_asc' && lat !== null && lng !== null) rows.sort((a, b) => (a.distance_m ?? 9e9) - (b.distance_m ?? 9e9));
  else rows.sort((a, b) => (b.trust_score ?? 0) - (a.trust_score ?? 0) || (b.avg_rating || 0) - (a.avg_rating || 0));

  const total = rows.length;
  const start = (page - 1) * limit;
  const items = rows.slice(start, start + limit);

  return ok(res, {
    items,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  });
});

// GET /api/v1/localities
router.get('/localities', (req, res) => {
  const db = getDb();
  const q = String(req.query.q || '').trim().toLowerCase();
  const rows = db.prepare(`
    SELECT locality, city, COUNT(*) as count, ROUND(AVG(lat), 4) as lat, ROUND(AVG(lng), 4) as lng
    FROM properties
    WHERE status = 'APPROVED' AND deleted_at IS NULL
      AND (LOWER(locality) LIKE ? OR LOWER(city) LIKE ?)
    GROUP BY locality, city
    ORDER BY count DESC
    LIMIT 20
  `).all(`%${q}%`, `%${q}%`);
  return ok(res, rows);
});

export default router;
