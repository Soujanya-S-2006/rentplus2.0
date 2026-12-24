import { v4 as uuidv4 } from 'uuid';
import { getDb } from '../db/database.js';
import { safeJsonParse } from '../utils/response.js';

export interface TrustFactor {
  key: string;
  label: string;
  weight: number;
  points: number;
  status: 'good' | 'warn' | 'bad' | 'neutral';
  explanation: string;
}

export function calculateAndSaveTrustScore(propertyId: string, triggerEvent = 'manual_recalc') {
  const db = getDb();
  const prop = db.prepare(`SELECT * FROM properties WHERE id = ?`).get(propertyId) as any;
  if (!prop) return null;

  const ownerProfile = db.prepare(`SELECT * FROM owner_profiles WHERE user_id = ?`).get(prop.owner_id) as any;
  const ownership = db
    .prepare(`SELECT * FROM ownership_verifications WHERE property_id = ? ORDER BY submitted_at DESC LIMIT 1`)
    .get(propertyId) as any;
  const dup = db
    .prepare(`SELECT * FROM duplicate_detection_results WHERE property_id = ? ORDER BY created_at DESC LIMIT 1`)
    .get(propertyId) as any;
  const rentEst = db
    .prepare(`SELECT * FROM rent_estimates WHERE property_id = ? ORDER BY created_at DESC LIMIT 1`)
    .get(propertyId) as any;
  const upheldReports = db
    .prepare(`SELECT COUNT(*) as cnt FROM property_reports WHERE property_id = ? AND status = 'upheld'`)
    .get(propertyId) as { cnt: number };
  const imageCount = db
    .prepare(`SELECT COUNT(*) as cnt FROM property_images WHERE property_id = ?`)
    .get(propertyId) as { cnt: number };

  const factors: TrustFactor[] = [];

  // 1. Owner identity verified (25)
  const ekycApproved = ownerProfile?.kyc_status === 'VERIFIED';
  const ekycPending = ownerProfile?.kyc_status === 'PENDING' || ownerProfile?.kyc_status === 'UNDER_REVIEW';
  factors.push({
    key: 'owner_identity',
    label: 'Owner KYC Verified',
    weight: 25,
    points: ekycApproved ? 25 : ekycPending ? 10 : 0,
    status: ekycApproved ? 'good' : ekycPending ? 'warn' : 'bad',
    explanation: ekycApproved
      ? 'Owner KYC documents were reviewed and approved by a RentPlus administrator (manual review, not government database verification).'
      : ekycPending
        ? 'Owner KYC is currently under manual admin review.'
        : 'Owner KYC is not yet verified by an administrator.',
  });

  // 2. Ownership proof approved (25)
  const ownerProofApproved = ownership?.status === 'APPROVED' || ownership?.status === 'approved';
  const ownerProofPending = ['UNDER_REVIEW', 'PENDING', 'under_review', 'pending'].includes(ownership?.status);
  factors.push({
    key: 'ownership_proof',
    label: 'Ownership Proof Approved',
    weight: 25,
    points: ownerProofApproved ? 25 : ownerProofPending ? 8 : 0,
    status: ownerProofApproved ? 'good' : ownerProofPending ? 'warn' : 'bad',
    explanation: ownerProofApproved
      ? 'Admin verified supporting ownership proof (sale deed, tax receipt, or electricity bill).'
      : ownerProofPending
        ? 'Ownership proof document is uploaded and awaiting admin approval.'
        : 'No approved ownership proof on file yet.',
  });

  // 3. Listing freshness / availability confirmed (15)
  let freshnessPts = 0;
  let freshnessStatus: TrustFactor['status'] = 'bad';
  let freshnessMsg = 'Availability has not been confirmed recently.';
  if (prop.last_confirmed_at) {
    const daysSince = Math.max(
      0,
      (Date.now() - new Date(prop.last_confirmed_at).getTime()) / (1000 * 60 * 60 * 24)
    );
    if (daysSince <= 7) {
      freshnessPts = 15;
      freshnessStatus = 'good';
      freshnessMsg = `Owner confirmed availability ${Math.floor(daysSince)} day(s) ago (fresh).`;
    } else if (daysSince <= 14) {
      freshnessPts = 10;
      freshnessStatus = 'warn';
      freshnessMsg = `Last confirmed ${Math.floor(daysSince)} days ago. Re-confirmation due soon.`;
    } else {
      freshnessPts = 4;
      freshnessStatus = 'bad';
      freshnessMsg = `Stale: last confirmed ${Math.floor(daysSince)} days ago.`;
    }
  }
  factors.push({
    key: 'availability_freshness',
    label: 'Listing Freshness & Availability',
    weight: 15,
    points: freshnessPts,
    status: freshnessStatus,
    explanation: freshnessMsg,
  });

  // 4. Duplicate cleanliness (10)
  let dupPts = 10;
  let dupStatus: TrustFactor['status'] = 'good';
  let dupMsg = 'No duplicate listing signals detected.';
  if (dup) {
    if (dup.admin_decision === 'not_duplicate' || dup.status === 'clear') {
      dupPts = 10;
      dupStatus = 'good';
      dupMsg = 'AI duplicate screening passed cleanly with no conflicting listings.';
    } else if (dup.status === 'possible_duplicate') {
      dupPts = 4;
      dupStatus = 'warn';
      dupMsg = `Flagged for possible duplicate similarity (score ${(dup.score * 100).toFixed(0)}%). Pending admin review.`;
    } else if (dup.status === 'confirmed_duplicate' || dup.admin_decision === 'mark_duplicate') {
      dupPts = 0;
      dupStatus = 'bad';
      dupMsg = 'Marked as a duplicate listing by RentPlus moderation.';
    }
  }
  factors.push({
    key: 'duplicate_cleanliness',
    label: 'Duplicate Cleanliness',
    weight: 10,
    points: dupPts,
    status: dupStatus,
    explanation: dupMsg,
  });

  // 5. Tenant reports (15)
  const reportPenalty = Math.min(15, (upheldReports?.cnt || 0) * 8);
  const reportPts = 15 - reportPenalty;
  factors.push({
    key: 'tenant_reports',
    label: 'Tenant Reports Standing',
    weight: 15,
    points: reportPts,
    status: reportPenalty === 0 ? 'good' : reportPenalty <= 8 ? 'warn' : 'bad',
    explanation:
      reportPenalty === 0
        ? 'No upheld reports against this listing from tenants.'
        : `${upheldReports.cnt} upheld tenant report(s) reduced this score by ${reportPenalty} pts.`,
  });

  // 6. Pricing fairness (5)
  let pricePts = 3;
  let priceStatus: TrustFactor['status'] = 'neutral';
  let priceMsg = 'Fair-rent comparison pending.';
  if (rentEst) {
    if (rentEst.label === 'fair' || rentEst.label === 'below_market') {
      pricePts = 5;
      priceStatus = 'good';
      priceMsg =
        rentEst.label === 'below_market'
          ? `Asking rent is below the estimated fair range (₹${rentEst.range_low.toLocaleString('en-IN')}–₹${rentEst.range_high.toLocaleString('en-IN')}).`
          : `Asking rent aligns with the fair-rent range (₹${rentEst.range_low.toLocaleString('en-IN')}–₹${rentEst.range_high.toLocaleString('en-IN')}).`;
    } else {
      pricePts = 1;
      priceStatus = 'warn';
      priceMsg = `Asking rent is above the estimated fair range (₹${rentEst.range_low.toLocaleString('en-IN')}–₹${rentEst.range_high.toLocaleString('en-IN')}).`;
    }
  }
  factors.push({
    key: 'pricing_fairness',
    label: 'Pricing Fairness',
    weight: 5,
    points: pricePts,
    status: priceStatus,
    explanation: priceMsg,
  });

  // 7. Listing completeness (5)
  const amenities = safeJsonParse<string[]>(prop.amenities, []);
  let compPts = 0;
  if (imageCount.cnt >= 3) compPts += 2;
  else if (imageCount.cnt >= 1) compPts += 1;
  if ((prop.description || '').length >= 60) compPts += 1;
  if (amenities.length >= 3) compPts += 1;
  if (prop.video_tour_url || safeJsonParse<any[]>(prop.virtual_tour_rooms, []).length >= 2) compPts += 1;
  factors.push({
    key: 'listing_completeness',
    label: 'Listing Completeness & Tour',
    weight: 5,
    points: compPts,
    status: compPts >= 4 ? 'good' : compPts >= 2 ? 'warn' : 'bad',
    explanation: `${imageCount.cnt} photos, ${amenities.length} amenities, and ${prop.video_tour_url ? 'video/virtual tour included' : 'room-by-room details'}.`,
  });

  const totalScore = Math.max(
    0,
    Math.min(100, factors.reduce((sum, f) => sum + f.points, 0))
  );
  const explanation =
    totalScore >= 85
      ? 'High Trust: Verified owner, approved proof, fresh availability, and clean screening.'
      : totalScore >= 65
        ? 'Moderate Trust: Most trust checks pass; review the factor breakdown before booking.'
        : 'Needs Caution: Some verification, freshness, or report signals need attention.';

  const factorsJson = JSON.stringify(factors);

  db.prepare(`
    INSERT INTO trust_scores (property_id, score, factors_json, explanation, updated_at)
    VALUES (?, ?, ?, ?, datetime('now'))
    ON CONFLICT(property_id) DO UPDATE SET
      score = excluded.score,
      factors_json = excluded.factors_json,
      explanation = excluded.explanation,
      updated_at = datetime('now')
  `).run(propertyId, totalScore, factorsJson, explanation);

  db.prepare(`
    INSERT INTO trust_score_history (id, property_id, score, factors_json, trigger_event)
    VALUES (?, ?, ?, ?, ?)
  `).run(uuidv4(), propertyId, totalScore, factorsJson, triggerEvent);

  return {
    property_id: propertyId,
    score: totalScore,
    explanation,
    factors,
  };
}
