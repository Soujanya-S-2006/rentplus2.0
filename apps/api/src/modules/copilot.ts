import { v4 as uuidv4 } from 'uuid';
import { getDb } from '../db/database.js';
import { safeJsonParse } from '../utils/response.js';
import { predictFairRent } from '../adapters/ai.js';

export interface CopilotSuggestion {
  label: string;
  href?: string;
  query?: string;
}

export interface CopilotResult {
  reply: string;
  matchedProperties: any[];
  suggestions: CopilotSuggestion[];
  sessionId: string;
}

const KNOWN_LOCALITIES = [
  'indiranagar',
  'koramangala',
  'hsr layout',
  'hsr',
  'whitefield',
  'bellandur',
  'jayanagar',
  'jp nagar',
  'btm layout',
  'btm',
  'electronic city',
  'marathahalli',
  'hebbal',
  'yelahanka',
  'malleswaram',
];

function extractBudget(text: string): number | null {
  const kMatch = text.match(/(?:under|below|max|within|<=?|budget)?\s*₹?\s*(\d{1,3})\s*k\b/i);
  if (kMatch) return Number(kMatch[1]) * 1000;
  const numMatch = text.match(/(?:under|below|max|within|<=?|budget)\s*₹?\s*(\d{4,6})/i);
  if (numMatch) return Number(numMatch[1]);
  return null;
}

function extractBhk(text: string): number | null {
  const m = text.match(/(\d)\s*bhk/i);
  return m ? Number(m[1]) : null;
}

function extractTypes(text: string): string[] {
  const t = text.toLowerCase();
  const types: string[] = [];
  if (/\bpg\b|paying guest|co-?living/.test(t)) types.push('pg');
  if (/\bhostel/.test(t)) types.push('hostel');
  if (/\blease\b|office|commercial/.test(t)) types.push('lease');
  if (/\bhouse\b|independent/.test(t)) types.push('house');
  if (/\bapartment\b|\bflat\b/.test(t)) types.push('apartment');
  if (/\bvilla\b/.test(t)) types.push('villa');
  if (/\bstudio\b/.test(t)) types.push('studio');
  return types;
}

function extractLocality(text: string): string | null {
  const lower = text.toLowerCase();
  for (const loc of KNOWN_LOCALITIES) {
    if (lower.includes(loc)) return loc === 'hsr' ? 'HSR Layout' : loc === 'btm' ? 'BTM Layout' : loc;
  }
  return null;
}

export async function handleCopilotQuery(params: {
  message: string;
  sessionId?: string;
  userId?: string | null;
  propertyId?: string | null;
}): Promise<CopilotResult> {
  const db = getDb();
  const sessionId = params.sessionId || uuidv4();
  const text = params.message.trim();
  const lower = text.toLowerCase();

  // Save user message
  db.prepare(`
    INSERT INTO copilot_messages (id, session_id, user_id, role, content)
    VALUES (?, ?, ?, 'user', ?)
  `).run(uuidv4(), sessionId, params.userId || null, text);

  let reply = '';
  let matchedProperties: any[] = [];
  let suggestions: CopilotSuggestion[] = [];

  // Context-aware single property questions
  if (params.propertyId && /(trust|score|fair|rent|price|worth|safe|owner|verified|map|location|tour|rating)/i.test(lower)) {
    const p = db.prepare(`
      SELECT p.*, ts.score as trust_score, ts.factors_json, ts.explanation as trust_explanation,
             re.predicted_rent, re.range_low, re.range_high, re.label as rent_label,
             u.name as owner_name, op.kyc_status
      FROM properties p
      JOIN users u ON u.id = p.owner_id
      LEFT JOIN owner_profiles op ON op.user_id = p.owner_id
      LEFT JOIN trust_scores ts ON ts.property_id = p.id
      LEFT JOIN rent_estimates re ON re.id = (
        SELECT id FROM rent_estimates WHERE property_id = p.id ORDER BY created_at DESC LIMIT 1
      )
      WHERE p.id = ?
    `).get(params.propertyId) as any;

    if (p) {
      const factors = safeJsonParse<any[]>(p.factors_json, []);
      if (/trust|score|safe|verified|owner/.test(lower)) {
        const topLines = factors.map((f) => `• **${f.label}:** ${f.points}/${f.weight} pts — ${f.explanation}`).join('\n');
        reply = `**${p.title}** has a **Trust Score of ${p.trust_score ?? 0}/100**.\n\n${p.trust_explanation || ''}\n\n${topLines}\n\nOwner **${p.owner_name}** KYC status: **${p.kyc_status || 'NOT_SUBMITTED'}** (manual admin review).`;
      } else if (/fair|rent|price|worth|deposit/.test(lower)) {
        const labelMap: Record<string, string> = {
          below_market: 'Below Market (Great Value)',
          fair: 'Fairly Priced',
          above_market: 'Above Market Average',
        };
        reply = `The asking rent for **${p.title}** is **₹${p.rent.toLocaleString('en-IN')}/month** (Deposit: ₹${p.deposit.toLocaleString('en-IN')}).\n\n• **AI Fair-Rent Estimate:** ₹${(p.predicted_rent || p.rent).toLocaleString('en-IN')}/month\n• **Typical Range:** ₹${(p.range_low || p.rent).toLocaleString('en-IN')} – ₹${(p.range_high || p.rent).toLocaleString('en-IN')}\n• **Verdict:** **${labelMap[p.rent_label] || 'Fair'}**`;
      } else {
        reply = `Here is a quick snapshot of **${p.title}** (${p.property_type.toUpperCase()} in ${p.locality}, ${p.city}):\n• Rent: ₹${p.rent.toLocaleString('en-IN')}/mo | Trust Score: **${p.trust_score ?? 0}/100**\n• Rating: **${Number(p.avg_rating || 0).toFixed(1)}★** (${p.review_count || 0} reviews)\n• Location: Click the **Open in Google Maps** button on the listing page for exact directions (${p.lat.toFixed(4)}, ${p.lng.toFixed(4)}).\n• You can book an in-person or video **House Tour** or start a **Live Chat** directly with ${p.owner_name}.`;
      }
      suggestions = [
        { label: 'How is Trust Score calculated?', query: 'Explain the trust score factors on RentPlus' },
        { label: 'Compare fair rent', query: `Is the rent fair for ${p.title}?` },
        { label: 'Browse similar listings', href: `/search?type=${p.property_type}&locality=${encodeURIComponent(p.locality)}` },
      ];
    }
  }

  // Fair rent estimation intent
  if (!reply && /(estimate|predict|fair rent|what should.*rent|average rent)/i.test(lower)) {
    const loc = extractLocality(text) || 'Koramangala';
    const bhk = extractBhk(text) || 2;
    const types = extractTypes(text);
    const pType = types[0] || 'apartment';
    const area = pType === 'hostel' || pType === 'pg' ? 180 : bhk * 520;
    const est = await predictFairRent({
      property_type: pType,
      locality: loc,
      city: 'Bengaluru',
      bhk,
      area_sqft: area,
      furnishing: lower.includes('unfurnished') ? 'unfurnished' : lower.includes('semi') ? 'semi_furnished' : 'furnished',
      amenities: ['WiFi', 'Parking', 'Power Backup'],
      sharing_type: lower.includes('single') ? 'single' : lower.includes('triple') ? 'triple' : 'double',
      meals_included: lower.includes('food') || lower.includes('meal'),
      asking_rent: 0,
    });
    reply = `Here is the **RentPlus AI Fair-Rent Estimate** for a **${pType === 'pg' || pType === 'hostel' ? pType.toUpperCase() : `${bhk} BHK ${pType}`}** in **${loc}** (furnished, ~${area} sq ft):\n\n• **Predicted Fair Rent:** **₹${est.predicted_rent.toLocaleString('en-IN')}/month**\n• **Fair Range:** ₹${est.range_low.toLocaleString('en-IN')} – ₹${est.range_high.toLocaleString('en-IN')}/month\n• **Model:** \`${est.model_version}\` (${est.source === 'python_ai_service' ? 'Live FastAPI ML Service' : 'Built-in Fallback Estimator'})\n\n*Note: Pilot estimates are trained on a curated seed dataset for Bengaluru.*`;
    suggestions = [
      { label: `Search ${pType} in ${loc}`, href: `/search?type=${pType}&q=${encodeURIComponent(loc)}` },
      { label: 'How Trust Score works', query: 'How is the trust score calculated?' },
    ];
  }

  // Trust score explanation intent
  if (!reply && /(how.*trust|trust score|explain.*trust|duplicate|verify|ekyc|dpdp|qr code)/i.test(lower)) {
    reply = `**How RentPlus Keeps Every Listing Trustworthy:**\n\nEvery listing gets a transparent **0–100 Trust Score**:\n• **25 pts** — Owner Identity Verified (eKYC sandbox adapter)\n• **25 pts** — Ownership Proof Approved by Admin (sale deed / tax receipt / electricity bill)\n• **15 pts** — Availability Freshness (re-confirmed every 7 days)\n• **10 pts** — Duplicate Cleanliness (AI image hash + text + address screening)\n• **15 pts** — Tenant Reports Standing (deducted for upheld reports)\n• **5 pts** — Pricing Fairness (asking rent vs AI fair-rent range)\n• **5 pts** — Listing Completeness (photos, amenities & house tour)\n\nEach published listing also receives a **live QR Code** so anyone visiting a property can scan and check real-time verification & availability status.`;
    suggestions = [
      { label: 'Explore high-trust listings (85+)', href: '/search?minTrust=85' },
      { label: 'Browse PGs & Hostels', href: '/search?type=pg' },
      { label: 'Browse Lease properties', href: '/search?type=lease' },
    ];
  }

  // Search listings intent (houses, apartments, hostels, PGs, lease)
  if (!reply) {
    const types = extractTypes(text);
    const maxBudget = extractBudget(text);
    const bhk = extractBhk(text);
    const locality = extractLocality(text);
    const wantsMeals = /meal|food|tiffin/.test(lower);
    const wantsFemale = /female|girls|women|ladies/.test(lower);
    const wantsMale = /male|boys|gents|men/.test(lower);

    const where: string[] = [`p.status = 'APPROVED'`, `p.deleted_at IS NULL`];
    const bindings: any[] = [];

    if (types.length > 0) {
      where.push(`p.property_type IN (${types.map(() => '?').join(',')})`);
      bindings.push(...types);
    }
    if (maxBudget) {
      where.push(`p.rent <= ?`);
      bindings.push(maxBudget);
    }
    if (bhk && !types.includes('pg') && !types.includes('hostel')) {
      where.push(`p.bhk = ?`);
      bindings.push(bhk);
    }
    if (locality) {
      where.push(`LOWER(p.locality) LIKE ?`);
      bindings.push(`%${locality.toLowerCase()}%`);
    }
    if (wantsMeals) {
      where.push(`p.meals_included = 1`);
    }
    if (wantsFemale) {
      where.push(`p.gender_preference IN ('female', 'coed', 'any')`);
    } else if (wantsMale) {
      where.push(`p.gender_preference IN ('male', 'coed', 'any')`);
    }

    const rows = db.prepare(`
      SELECT p.id, p.title, p.property_type, p.listing_mode, p.bhk, p.rent, p.deposit,
             p.locality, p.city, p.sharing_type, p.meals_included, p.gender_preference,
             p.avg_rating, p.review_count, p.lat, p.lng,
             ts.score as trust_score, re.label as rent_label,
             (SELECT url FROM property_images WHERE property_id = p.id ORDER BY is_cover DESC, sort_order ASC LIMIT 1) as cover_url
      FROM properties p
      LEFT JOIN trust_scores ts ON ts.property_id = p.id
      LEFT JOIN rent_estimates re ON re.id = (
        SELECT id FROM rent_estimates WHERE property_id = p.id ORDER BY created_at DESC LIMIT 1
      )
      WHERE ${where.join(' AND ')}
      ORDER BY COALESCE(ts.score, 0) DESC, p.avg_rating DESC
      LIMIT 5
    `).all(...bindings) as any[];

    if (rows.length > 0) {
      matchedProperties = rows;
      const summaryFilters = [
        types.length ? types.map((t) => t.toUpperCase()).join('/') : 'all types',
        locality ? `in ${locality}` : 'across Bengaluru',
        maxBudget ? `under ₹${maxBudget.toLocaleString('en-IN')}` : null,
        bhk ? `${bhk} BHK` : null,
        wantsMeals ? 'with meals' : null,
      ].filter(Boolean).join(' · ');

      reply = `I found **${rows.length} verified listing(s)** matching **${summaryFilters}**:\n\n` +
        rows.map((r, i) =>
          `${i + 1}. **${r.title}** (${r.property_type.toUpperCase()}) — ₹${r.rent.toLocaleString('en-IN')}/mo · Trust **${r.trust_score ?? 0}/100** · ${Number(r.avg_rating || 0).toFixed(1)}★ · ${r.locality}`
        ).join('\n') +
        `\n\nClick any card below to view **photos, virtual house tour, Google Maps location, comments, ratings, or chat directly with the owner**.`;

      suggestions = [
        { label: 'View all matching results', href: `/search${types.length === 1 ? `?type=${types[0]}` : ''}` },
        { label: 'Show lease properties', query: 'Find available lease properties' },
        { label: 'Estimate fair rent in Indiranagar', query: 'Estimate fair rent for 2 BHK apartment in Indiranagar' },
      ];
    } else {
      // Fallback: suggest top listings overall
      const topRows = db.prepare(`
        SELECT p.id, p.title, p.property_type, p.rent, p.locality, p.city, p.avg_rating,
               ts.score as trust_score,
               (SELECT url FROM property_images WHERE property_id = p.id ORDER BY is_cover DESC, sort_order ASC LIMIT 1) as cover_url
        FROM properties p
        LEFT JOIN trust_scores ts ON ts.property_id = p.id
        WHERE p.status = 'APPROVED' AND p.deleted_at IS NULL
        ORDER BY COALESCE(ts.score, 0) DESC LIMIT 3
      `).all() as any[];
      matchedProperties = topRows;
      reply = `I didn't find an exact match for that filter right now, so here are our **top ${topRows.length} highest-trust verified listings** you can explore right away!\n\nTry asking things like:\n• *"Find a PG with meals under 12k"*\n• *"Show hostels in Koramangala or HSR"*\n• *"Find commercial or residential lease spaces"*\n• *"Estimate fair rent for 2 BHK in Indiranagar"*`;
      suggestions = [
        { label: 'PGs with meals', query: 'Find PG with meals under 15k' },
        { label: 'Student hostels', query: 'Show hostels available' },
        { label: 'Lease availability', query: 'Find lease properties' },
      ];
    }
  }

  db.prepare(`
    INSERT INTO copilot_messages (id, session_id, user_id, role, content, metadata_json)
    VALUES (?, ?, ?, 'assistant', ?, ?)
  `).run(uuidv4(), sessionId, params.userId || null, reply, JSON.stringify({ matchedProperties, suggestions }));

  return { reply, matchedProperties, suggestions, sessionId };
}
