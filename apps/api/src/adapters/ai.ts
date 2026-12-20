import { v4 as uuidv4 } from 'uuid';
import { config } from '../config.js';
import { getDb } from '../db/database.js';
import { safeJsonParse } from '../utils/response.js';
import { logger } from '../utils/logger.js';

export interface RentPredictInput {
  property_type: string;
  listing_mode?: string;
  locality: string;
  city: string;
  bhk: number;
  area_sqft: number;
  furnishing: string;
  amenities: string[];
  floor?: number;
  age_years?: number;
  sharing_type?: string;
  meals_included?: boolean;
  asking_rent: number;
}

export interface RentPredictResult {
  predicted_rent: number;
  range_low: number;
  range_high: number;
  label: 'below_market' | 'fair' | 'above_market';
  model_version: string;
  source: 'python_ai_service' | 'local_fallback';
}

const LOCALITY_MULTIPLIERS: Record<string, number> = {
  indiranagar: 1.32,
  koramangala: 1.28,
  hsr: 1.18,
  'hsr layout': 1.18,
  whitefield: 1.08,
  bellandur: 1.12,
  jayanagar: 1.16,
  'jp nagar': 1.06,
  marathahalli: 0.98,
  btm: 0.96,
  'btm layout': 0.96,
  'electronic city': 0.85,
  yelahanka: 0.88,
  hebbal: 1.05,
  malleswaram: 1.15,
};

function computeLocalFairRent(input: RentPredictInput): RentPredictResult {
  const locKey = (input.locality || '').trim().toLowerCase();
  const locMult = LOCALITY_MULTIPLIERS[locKey] ?? 1.0;

  let base = 0;
  if (input.property_type === 'hostel' || input.property_type === 'pg') {
    const sharingBase: Record<string, number> = {
      single: 14500,
      double: 9800,
      triple: 7200,
      dorm: 5200,
      entire: 15000,
    };
    base = (sharingBase[input.sharing_type || 'double'] || 9500) * locMult;
    if (input.meals_included) base += 2400;
    if (input.furnishing === 'furnished') base += 900;
  } else if (input.property_type === 'lease') {
    // Monthly equivalent or lease benchmark
    base = (input.area_sqft * 42 + input.bhk * 3500) * locMult;
    if (input.furnishing === 'furnished') base *= 1.18;
    else if (input.furnishing === 'semi_furnished') base *= 1.08;
  } else {
    const typeMult: Record<string, number> = {
      villa: 1.35,
      house: 1.12,
      apartment: 1.05,
      studio: 0.95,
    };
    const sqftRate = 24;
    const bhkBonus = input.bhk * 4200;
    base = (input.area_sqft * sqftRate + bhkBonus) * (typeMult[input.property_type] || 1.0) * locMult;
    if (input.furnishing === 'furnished') base *= 1.18;
    else if (input.furnishing === 'semi_furnished') base *= 1.08;
    const amenityBonus = Math.min(3500, (input.amenities?.length || 0) * 450);
    base += amenityBonus;
    const ageDiscount = Math.max(0.84, 1 - (input.age_years || 0) * 0.012);
    base *= ageDiscount;
  }

  const predicted = Math.max(3500, Math.round(base / 500) * 500);
  const low = Math.round((predicted * 0.88) / 500) * 500;
  const high = Math.round((predicted * 1.12) / 500) * 500;

  let label: RentPredictResult['label'] = 'fair';
  if (input.asking_rent < low) label = 'below_market';
  else if (input.asking_rent > high) label = 'above_market';

  return {
    predicted_rent: predicted,
    range_low: low,
    range_high: high,
    label,
    model_version: 'rent-ridge-rf-v1.2-fallback',
    source: 'local_fallback',
  };
}

export async function predictFairRent(input: RentPredictInput): Promise<RentPredictResult> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1800);
    const res = await fetch(`${config.aiServiceUrl}/ai/v1/rent/predict`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': config.aiServiceApiKey,
      },
      body: JSON.stringify(input),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (res.ok) {
      const json = (await res.json()) as any;
      const predicted = Number(json.predicted_rent);
      const [low, high] = json.range as [number, number];
      let label: RentPredictResult['label'] = 'fair';
      if (input.asking_rent < low) label = 'below_market';
      else if (input.asking_rent > high) label = 'above_market';
      return {
        predicted_rent: predicted,
        range_low: low,
        range_high: high,
        label,
        model_version: json.model_version || 'rent-xgb-v1.2',
        source: 'python_ai_service',
      };
    }
  } catch {
    // Graceful degradation when Python AI service is not running
  }
  return computeLocalFairRent(input);
}

export function saveRentEstimate(propertyId: string, result: RentPredictResult, inputSnapshot: unknown) {
  const db = getDb();
  const id = uuidv4();
  db.prepare(`
    INSERT INTO rent_estimates (id, property_id, predicted_rent, range_low, range_high, label, model_version, input_snapshot_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    propertyId,
    result.predicted_rent,
    result.range_low,
    result.range_high,
    result.label,
    result.model_version,
    JSON.stringify(inputSnapshot)
  );
  return { id, ...result };
}

function jaccardSimilarity(a: string, b: string): number {
  const tokensA = new Set((a || '').toLowerCase().replace(/[^a-z0-9\s]/g, '').split(/\s+/).filter(Boolean));
  const tokensB = new Set((b || '').toLowerCase().replace(/[^a-z0-9\s]/g, '').split(/\s+/).filter(Boolean));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let inter = 0;
  for (const t of tokensA) if (tokensB.has(t)) inter++;
  return inter / (tokensA.size + tokensB.size - inter);
}

function hammingSimilarity(h1?: string | null, h2?: string | null): number {
  if (!h1 || !h2 || h1.length !== h2.length) return 0;
  let same = 0;
  for (let i = 0; i < h1.length; i++) if (h1[i] === h2[i]) same++;
  return same / h1.length;
}

export async function runDuplicateCheck(propertyId: string) {
  const db = getDb();
  const prop = db.prepare(`SELECT * FROM properties WHERE id = ?`).get(propertyId) as any;
  if (!prop) return null;

  const myImages = db.prepare(`SELECT phash FROM property_images WHERE property_id = ?`).all(propertyId) as { phash: string | null }[];
  const owner = db.prepare(`SELECT mobile FROM users WHERE id = ?`).get(prop.owner_id) as { mobile: string } | undefined;

  // Compare against other non-deleted listings
  const others = db.prepare(`
    SELECT p.*, u.mobile as owner_mobile
    FROM properties p
    JOIN users u ON u.id = p.owner_id
    WHERE p.id != ? AND p.deleted_at IS NULL AND p.status NOT IN ('draft', 'rejected')
  `).all(propertyId) as any[];

  const matches: Array<{
    property_id: string;
    title: string;
    locality: string;
    image_hash_sim: number;
    embedding_sim: number;
    text_sim: number;
    address_match: number;
    combined_score: number;
  }> = [];

  for (const other of others) {
    const otherImages = db
      .prepare(`SELECT phash FROM property_images WHERE property_id = ?`)
      .all(other.id) as { phash: string | null }[];

    let maxHashSim = 0;
    for (const mi of myImages) {
      for (const oi of otherImages) {
        maxHashSim = Math.max(maxHashSim, hammingSimilarity(mi.phash, oi.phash));
      }
    }

    const titleSim = jaccardSimilarity(prop.title, other.title);
    const descSim = jaccardSimilarity(prop.description, other.description);
    const textSim = Number(((titleSim * 0.55) + (descSim * 0.45)).toFixed(3));
    const addrSim = jaccardSimilarity(prop.address, other.address);
    const sameCoords = Math.abs(prop.lat - other.lat) < 0.0005 && Math.abs(prop.lng - other.lng) < 0.0005;
    const samePhone = owner?.mobile && other.owner_mobile && owner.mobile === other.owner_mobile && prop.owner_id !== other.owner_id;
    const addressMatch = sameCoords ? 1 : addrSim > 0.7 ? 0.9 : samePhone ? 0.85 : Number((addrSim * 0.7).toFixed(3));
    const embeddingSim = Number(((textSim * 0.6) + (maxHashSim * 0.4)).toFixed(3));

    // PRD Section 4.5.1 weighted score
    const combined = Number(
      (0.30 * maxHashSim + 0.25 * embeddingSim + 0.25 * textSim + 0.20 * addressMatch).toFixed(3)
    );

    if (combined >= 0.45 || (sameCoords && prop.bhk === other.bhk && prop.property_type === other.property_type)) {
      matches.push({
        property_id: other.id,
        title: other.title,
        locality: other.locality,
        image_hash_sim: Number(maxHashSim.toFixed(3)),
        embedding_sim: embeddingSim,
        text_sim: textSim,
        address_match: Number(addressMatch.toFixed(3)),
        combined_score: combined,
      });
    }
  }

  matches.sort((a, b) => b.combined_score - a.combined_score);
  const top = matches[0];
  let status: 'clear' | 'possible_duplicate' | 'confirmed_duplicate' = 'clear';
  let score = top ? top.combined_score : 0;
  let modelVersion = 'dup-hybrid-v1.1-fallback';

  // Try Python AI service if online
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1800);
    const res = await fetch(`${config.aiServiceUrl}/ai/v1/duplicates/check`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': config.aiServiceApiKey,
      },
      body: JSON.stringify({
        property_id: propertyId,
        address: prop.address,
        title: prop.title,
        description: prop.description,
        owner_phone: owner?.mobile || '',
        candidates: others.slice(0, 30).map((o) => ({
          property_id: o.id,
          title: o.title,
          description: o.description,
          address: o.address,
          locality: o.locality,
          owner_phone: o.owner_mobile || '',
          lat: o.lat,
          lng: o.lng,
        })),
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (res.ok) {
      const json = (await res.json()) as any;
      if (json.score >= score) {
        score = json.score;
        modelVersion = json.model_version || 'dup-python-v1.1';
      }
      logger.info({ propertyId, score }, 'Duplicate check completed via Python AI service');
    }
  } catch {
    // Graceful local fallback
  }

  if (score >= 0.82) status = 'confirmed_duplicate';
  else if (score >= 0.52) status = 'possible_duplicate';

  const id = uuidv4();
  db.prepare(`
    INSERT INTO duplicate_detection_results
      (id, property_id, status, score, matched_property_id, matches_json, model_version)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    propertyId,
    status,
    score,
    top?.property_id || null,
    JSON.stringify(matches.slice(0, 5)),
    modelVersion
  );

  return {
    id,
    property_id: propertyId,
    status,
    score,
    matched_property_id: top?.property_id || null,
    matches: matches.slice(0, 5),
    model_version: modelVersion,
  };
}
