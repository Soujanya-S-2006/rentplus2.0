import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { getDb } from './database.js';
import { config } from '../config.js';
import { calculateAndSaveTrustScore } from '../modules/trustScore.js';
import { ensureQrForProperty } from '../modules/qr.js';
import { hashPassword, hashValue, isPasswordStrong } from '../utils/crypto.js';

function ensureDemoDocument(fileName: string, content: string): string {
  if (!fs.existsSync(config.privateUploadsDir)) {
    fs.mkdirSync(config.privateUploadsDir, { recursive: true });
  }
  const fullPath = path.join(config.privateUploadsDir, fileName);
  if (!fs.existsSync(fullPath)) {
    fs.writeFileSync(fullPath, content, 'utf-8');
  }
  return fileName;
}

export async function runSeed() {
  const db = getDb();

  const existing = db.prepare(`SELECT COUNT(*) as cnt FROM users`).get() as { cnt: number };
  if (existing.cnt > 0) {
    console.log('Database already seeded. Skipping duplicate seed.');
    return;
  }

  console.log('Seeding RentPlus SQLite database...');

  // Local demo fixtures ONLY — never real verification or real government IDs.
  // Admin password is never hardcoded: supplied via SEED_ADMIN_PASSWORD or generated randomly for this local database.
  const adminPlain =
    process.env.SEED_ADMIN_PASSWORD ||
    `RpAdmin!${crypto.randomBytes(9).toString('base64url')}`;
  if (!isPasswordStrong(adminPlain)) {
    throw new Error('SEED_ADMIN_PASSWORD must be at least 10 chars with uppercase, lowercase, digit and symbol');
  }
  const adminPass = await hashPassword(adminPlain);
  const ownerPass = await hashPassword('Owner@123');
  const tenantPass = await hashPassword('Tenant@123');

  const ids = {
    admin: 'user-admin-01',
    owner1: 'user-owner-rajesh',
    owner2: 'user-owner-priya',
    owner3: 'user-owner-suresh',
    tenant1: 'user-tenant-ananya',
    tenant2: 'user-tenant-karthik',
  };

  // Users — local demo fixtures; contact timestamps exist only because these are pre-seeded local demo accounts.
  const insertUser = db.prepare(`
    INSERT INTO users (id, role, name, email, mobile, password_hash, status, email_verified_at, mobile_verified_at, password_changed_at)
    VALUES (?, ?, ?, ?, ?, ?, 'active', datetime('now'), datetime('now'), datetime('now'))
  `);
  insertUser.run(ids.admin, 'admin', 'Meera Krishnan (Admin)', 'admin@rentplus.local', '+919999000001', adminPass);
  insertUser.run(ids.owner1, 'owner', 'Rajesh Kumar', 'rajesh@owner.local', '+919876543210', ownerPass);
  insertUser.run(ids.owner2, 'owner', 'Priya Nair', 'priya@owner.local', '+919876543211', ownerPass);
  insertUser.run(ids.owner3, 'owner', 'Suresh Reddy', 'suresh@owner.local', '+919876543212', ownerPass);
  insertUser.run(ids.tenant1, 'tenant', 'Ananya Sharma', 'ananya@tenant.local', '+919123456780', tenantPass);
  insertUser.run(ids.tenant2, 'tenant', 'Karthik Rao', 'karthik@tenant.local', '+919123456781', tenantPass);

  // Profiles — canonical KYC statuses; demo fixture approvals are labelled as such, not real government verification.
  const insertOwnerProfile = db.prepare(`
    INSERT INTO owner_profiles (
      user_id, ekyc_status, kyc_status, ekyc_ref_id, ekyc_verified_at, kyc_verification_method,
      kyc_provider, kyc_provider_ref, kyc_submitted_at, kyc_reviewed_at, kyc_reviewed_by,
      legal_name, address_line1, city, state, pincode, consent_accepted_at,
      company_name, bio, response_rate
    ) VALUES (?, ?, ?, ?, ?, 'sandbox_simulated', 'local_demo_fixture', ?, datetime('now', '-30 days'), ?, ?, ?, ?, 'Bengaluru', 'Karnataka', '560038', datetime('now', '-30 days'), ?, ?, ?)
  `);
  insertOwnerProfile.run(ids.owner1, 'approved', 'VERIFIED', 'DEMO-KYC-RK2026', new Date(Date.now() - 25 * 86400000).toISOString(), 'DEMO-KYC-RK2026', new Date(Date.now() - 25 * 86400000).toISOString(), ids.admin, 'Rajesh Kumar', '42, 12th Main Road, HAL 2nd Stage, Indiranagar', 'Direct Homeowner', 'Local demo homeowner fixture for Bengaluru apartments, houses, and long-term leases.', 98);
  insertOwnerProfile.run(ids.owner2, 'approved', 'VERIFIED', 'DEMO-KYC-PN2026', new Date(Date.now() - 18 * 86400000).toISOString(), 'DEMO-KYC-PN2026', new Date(Date.now() - 18 * 86400000).toISOString(), ids.admin, 'Priya Nair', '80, 5th Cross, Koramangala 4th Block', 'Nair Living Spaces', 'Local demo owner fixture for PGs, hostels, and residential units in South Bengaluru.', 96);
  insertOwnerProfile.run(ids.owner3, 'under_review', 'PENDING', 'DEMO-KYC-SR2026', null, 'DEMO-KYC-SR2026', null, null, 'Suresh Reddy', '12, 3rd Main, BTM Layout', 'Direct Owner', 'Local demo owner fixture awaiting manual admin KYC review.', 90);

  db.prepare(`INSERT INTO tenant_profiles (user_id, occupation, preferred_city, preferred_budget_max, preferred_type) VALUES (?, ?, ?, ?, ?)`)
    .run(ids.tenant1, 'Software Engineer', 'Bengaluru', 35000, 'apartment');
  db.prepare(`INSERT INTO tenant_profiles (user_id, occupation, preferred_city, preferred_budget_max, preferred_type) VALUES (?, ?, ?, ?, ?)`)
    .run(ids.tenant2, 'Postgraduate Student', 'Bengaluru', 15000, 'hostel');

  // Consents (DPDP Act 2023)
  const insertConsent = db.prepare(`INSERT INTO consents (id, user_id, consent_type, policy_version, ip_address) VALUES (?, ?, ?, 'dpdp-2023-v1', '127.0.0.1')`);
  insertConsent.run(uuidv4(), ids.owner1, 'identity_verification_kyc');
  insertConsent.run(uuidv4(), ids.owner2, 'identity_verification_kyc');
  insertConsent.run(uuidv4(), ids.owner3, 'identity_verification_kyc');

  // Legacy identity verification rows (retained for backward compatibility, labelled as local demo fixtures).
  const insertIdVer = db.prepare(`
    INSERT INTO identity_verifications (id, owner_id, provider, reference_id, id_type, status, notes, reviewed_by, reviewed_at)
    VALUES (?, ?, 'local_demo_fixture', ?, 'demo_government_id_placeholder', ?, ?, ?, ?)
  `);
  insertIdVer.run('idv-01', ids.owner1, 'DEMO-KYC-RK2026', 'approved', 'Local demo fixture manually approved for workflow testing only; no real ID verified.', ids.admin, new Date(Date.now() - 24 * 86400000).toISOString());
  insertIdVer.run('idv-02', ids.owner2, 'DEMO-KYC-PN2026', 'approved', 'Local demo fixture manually approved for workflow testing only; no real ID verified.', ids.admin, new Date(Date.now() - 17 * 86400000).toISOString());
  insertIdVer.run('idv-03', ids.owner3, 'DEMO-KYC-SR2026', 'under_review', 'Local demo fixture awaiting manual admin KYC review; no real ID uploaded.', null, null);

  // Canonical owner KYC records and private demo document placeholders (NEVER real Aadhaar/PAN data).
  const demoKycDocKey = 'demo-kyc-placeholder.txt';
  const demoKycDocPath = path.join(config.kycUploadsDir, demoKycDocKey);
  if (!fs.existsSync(demoKycDocPath)) {
    fs.writeFileSync(
      demoKycDocPath,
      'RENTPLUS LOCAL DEMO FIXTURE\nNOT A REAL IDENTITY OR ADDRESS DOCUMENT\nNo Aadhaar, PAN, passport, or other sensitive personal ID data is stored here.\n',
      'utf-8'
    );
  }
  const demoKycContent = fs.readFileSync(demoKycDocPath);
  const demoKycSha = hashValue(demoKycContent.toString('base64'));
  const insertKyc = db.prepare(`
    INSERT INTO owner_kyc (
      id, owner_id, legal_name, contact_email, contact_mobile, address_line1, city, state, pincode,
      identity_doc_type, verification_method, provider_name, provider_reference, status,
      consent_accepted_at, submitted_at, reviewed_by, reviewed_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'Bengaluru', 'Karnataka', ?, 'other_government_id',
      'sandbox_simulated', 'local_demo_fixture', ?, ?, datetime('now', '-30 days'), datetime('now', '-30 days'), ?, ?)
  `);
  const insertKycDoc = db.prepare(`
    INSERT INTO kyc_documents (id, kyc_id, owner_id, doc_category, object_key, original_name, mime_type, size_bytes, sha256)
    VALUES (?, ?, ?, ?, ?, ?, 'text/plain', ?, ?)
  `);
  const kycFixtures = [
    { id: 'kyc-demo-rajesh', owner: ids.owner1, name: 'Rajesh Kumar', email: 'rajesh@owner.local', mobile: '+919876543210', addr: '42, 12th Main Road, HAL 2nd Stage, Indiranagar', pin: '560038', ref: 'DEMO-KYC-RK2026', status: 'VERIFIED', reviewer: ids.admin, reviewedAt: new Date(Date.now() - 25 * 86400000).toISOString() },
    { id: 'kyc-demo-priya', owner: ids.owner2, name: 'Priya Nair', email: 'priya@owner.local', mobile: '+919876543211', addr: '80, 5th Cross, Koramangala 4th Block', pin: '560034', ref: 'DEMO-KYC-PN2026', status: 'VERIFIED', reviewer: ids.admin, reviewedAt: new Date(Date.now() - 18 * 86400000).toISOString() },
    { id: 'kyc-demo-suresh', owner: ids.owner3, name: 'Suresh Reddy', email: 'suresh@owner.local', mobile: '+919876543212', addr: '12, 3rd Main, BTM Layout', pin: '560076', ref: 'DEMO-KYC-SR2026', status: 'PENDING', reviewer: null, reviewedAt: null },
  ];
  for (const k of kycFixtures) {
    insertKyc.run(k.id, k.owner, k.name, k.email, k.mobile, k.addr, k.pin, k.ref, k.status, k.reviewer, k.reviewedAt);
    for (const category of ['identity_proof', 'address_proof', 'ownership_proof']) {
      insertKycDoc.run(
        uuidv4(), k.id, k.owner, category, demoKycDocKey,
        `demo-${category}-placeholder.txt`, demoKycContent.length, demoKycSha
      );
    }
  }

  // Model versions
  db.prepare(`
    INSERT INTO model_versions (id, name, version, algorithm, metrics_json, dataset_note, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    'mv-01',
    'Fair-Rent Estimator',
    'rent-xgb-v1.2',
    'XGBoost Regressor (fallback: Ridge+RF heuristic)',
    JSON.stringify({ mae: 2480, rmse: 3620, r2: 0.87, samples: 1200, cv_folds: 5 }),
    'Seed pilot dataset curated for Bengaluru residential, PG, hostel, and lease segments. Clearly labeled synthetic/pilot benchmark.',
    1
  );
  db.prepare(`
    INSERT INTO model_versions (id, name, version, algorithm, metrics_json, dataset_note, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    'mv-02',
    'Duplicate Detector',
    'dup-hybrid-v1.1',
    'pHash + Text Jaccard + Geo/Address + Phone Signal',
    JSON.stringify({ precision: 0.91, recall: 0.86, f1: 0.88, threshold_review: 0.52, threshold_confirm: 0.82 }),
    'Evaluated on labelled duplicate test pairs including cropped photos and paraphrased titles.',
    1
  );

  // Seed sample demo ownership document in private storage
  const demoDocKey = ensureDemoDocument(
    'demo-ownership-proof.txt',
    'RENTPLUS SANDBOX DEMO DOCUMENT\nType: Property Tax Receipt (Simulated)\nNote: Do not upload real Aadhaar or sensitive IDs in sandbox mode.\nStatus: Demo Verification Record.'
  );

  const nowIso = new Date().toISOString();
  const twoDaysAgo = new Date(Date.now() - 2 * 86400000).toISOString();
  const fourDaysAgo = new Date(Date.now() - 4 * 86400000).toISOString();

  const seedImages = {
    living: '/uploads/seed/living-room.jpg',
    bedroom: '/uploads/seed/bedroom.jpg',
    kitchen: '/uploads/seed/kitchen.jpg',
    hostel: '/uploads/seed/hostel-room.jpg',
    pg: '/uploads/seed/pg-lounge.jpg',
    office: '/uploads/seed/office-lease.jpg',
  };

  const properties = [
    {
      id: 'prop-ind-2bhk',
      owner_id: ids.owner1,
      title: 'Sunlit 2BHK Apartment near 100ft Road',
      description: 'Directly listed by owner — bright corner 2BHK apartment with balcony, modular kitchen, cross-ventilation, and covered car parking. Just 5 minutes walk to Indiranagar Metro, cafes, and parks. Zero brokerage, transparent society charges.',
      property_type: 'apartment',
      listing_mode: 'rent',
      bhk: 2,
      area_sqft: 1180,
      floor: 3,
      total_floors: 5,
      age_years: 3,
      furnishing: 'furnished',
      amenities: ['WiFi', 'Parking', 'Lift', 'Power Backup', 'Security', 'Balcony', 'Modular Kitchen', 'RO Water'],
      rent: 36000,
      deposit: 140000,
      maintenance_fee: 3200,
      address: '42, 12th Main Road, HAL 2nd Stage, Indiranagar',
      locality: 'Indiranagar',
      city: 'Bengaluru',
      pincode: '560038',
      lat: 12.9719,
      lng: 77.6412,
      available_from: '2026-12-25',
      status: 'APPROVED',
      last_confirmed_at: twoDaysAgo,
      sharing_type: 'entire',
      gender_preference: 'any',
      meals_included: 0,
      curfew_time: null,
      beds_available: null,
      total_beds: null,
      attached_bathroom: 1,
      lease_duration_months: 11,
      lock_in_months: 6,
      lease_type: null,
      lease_amount: null,
      video_tour_url: 'https://www.youtube.com/embed/ScMzIvxBSi4',
      images: [
        { url: seedImages.living, room_label: 'Living Room', caption: 'Sunlit living room with balcony view', phash: 'a1b2c3d4e5f60111' },
        { url: seedImages.bedroom, room_label: 'Master Bedroom', caption: 'Furnished queen bedroom with full wardrobe', phash: 'b2c3d4e5f6012222' },
        { url: seedImages.kitchen, room_label: 'Modular Kitchen', caption: 'Granite countertop modular kitchen with chimney', phash: 'c3d4e5f601233333' },
      ],
      predicted_rent: 37500,
      range_low: 33000,
      range_high: 42000,
      rent_label: 'fair',
      dup_status: 'clear',
      dup_score: 0.12,
    },
    {
      id: 'prop-jay-3bhk',
      owner_id: ids.owner1,
      title: 'Spacious 3BHK Independent Family House',
      description: 'Peaceful independent 3BHK house on a tree-lined street in Jayanagar 4th Block. Ideal for families seeking privacy, ample natural light, private portico parking, solar water heater, and proximity to schools and metro.',
      property_type: 'house',
      listing_mode: 'rent',
      bhk: 3,
      area_sqft: 1850,
      floor: 1,
      total_floors: 2,
      age_years: 6,
      furnishing: 'semi_furnished',
      amenities: ['Parking', 'Solar Heater', 'Pet Friendly', 'Security', 'Modular Kitchen', 'Balcony', '24x7 Water'],
      rent: 42000,
      deposit: 200000,
      maintenance_fee: 0,
      address: '18, 9th Cross, 4th Block, Jayanagar',
      locality: 'Jayanagar',
      city: 'Bengaluru',
      pincode: '560011',
      lat: 12.9250,
      lng: 77.5938,
      available_from: '2027-01-01',
      status: 'APPROVED',
      last_confirmed_at: twoDaysAgo,
      sharing_type: 'entire',
      gender_preference: 'any',
      meals_included: 0,
      curfew_time: null,
      beds_available: null,
      total_beds: null,
      attached_bathroom: 1,
      lease_duration_months: 11,
      lock_in_months: 6,
      lease_type: null,
      lease_amount: null,
      video_tour_url: null,
      images: [
        { url: seedImages.living, room_label: 'Family Hall', caption: 'Airy living and dining hall', phash: 'd4e5f60123444441' },
        { url: seedImages.bedroom, room_label: 'Master Bedroom', caption: 'Spacious master bedroom with large window', phash: 'd4e5f60123444442' },
        { url: seedImages.kitchen, room_label: 'Kitchen', caption: 'Modern kitchen with utility space', phash: 'd4e5f60123444443' },
      ],
      predicted_rent: 46000,
      range_low: 41000,
      range_high: 51000,
      rent_label: 'fair',
      dup_status: 'clear',
      dup_score: 0.08,
    },
    {
      id: 'prop-hsr-studio',
      owner_id: ids.owner1,
      title: 'Modern Furnished Studio near Agara Lake',
      description: 'Cozy fully furnished studio ideal for working professionals. Includes queen bed, work desk, smart TV, high-speed WiFi, kitchenette, and rooftop terrace access. Great value below typical HSR Sector 2 rent.',
      property_type: 'studio',
      listing_mode: 'rent',
      bhk: 1,
      area_sqft: 520,
      floor: 2,
      total_floors: 4,
      age_years: 2,
      furnishing: 'furnished',
      amenities: ['WiFi', 'AC', 'Lift', 'Power Backup', 'Washing Machine', 'Security', 'Bike Parking'],
      rent: 19500,
      deposit: 50000,
      maintenance_fee: 1500,
      address: '214, 14th Main, Sector 2, HSR Layout',
      locality: 'HSR Layout',
      city: 'Bengaluru',
      pincode: '560102',
      lat: 12.9121,
      lng: 77.6446,
      available_from: '2026-12-22',
      status: 'APPROVED',
      last_confirmed_at: fourDaysAgo,
      sharing_type: 'single',
      gender_preference: 'any',
      meals_included: 0,
      curfew_time: null,
      beds_available: 1,
      total_beds: 1,
      attached_bathroom: 1,
      lease_duration_months: 11,
      lock_in_months: 3,
      lease_type: null,
      lease_amount: null,
      video_tour_url: null,
      images: [
        { url: seedImages.bedroom, room_label: 'Studio Suite', caption: 'Bright sleeping and study area', phash: 'e5f6012345555551' },
        { url: seedImages.kitchen, room_label: 'Kitchenette', caption: 'Compact modern cooking counter', phash: 'e5f6012345555552' },
        { url: seedImages.living, room_label: 'Lounge Corner', caption: 'Natural daylight window seating', phash: 'e5f6012345555553' },
      ],
      predicted_rent: 23500,
      range_low: 20500,
      range_high: 26500,
      rent_label: 'below_market',
      dup_status: 'clear',
      dup_score: 0.05,
    },
    {
      id: 'prop-kora-pg',
      owner_id: ids.owner2,
      title: 'UrbanNest Co-Living PG with Homely Meals',
      description: 'Clean, modern co-living PG in Koramangala 5th Block with nutritious breakfast & dinner, high-speed fiber WiFi, housekeeping, washing machines, and vibrant common lounge. Zero brokerage and flexible monthly stay.',
      property_type: 'pg',
      listing_mode: 'sharing',
      bhk: 1,
      area_sqft: 240,
      floor: 2,
      total_floors: 5,
      age_years: 1,
      furnishing: 'furnished',
      amenities: ['WiFi', 'Meals Included', 'Housekeeping', 'Laundry', 'Power Backup', 'CCTV', 'Common Lounge', 'RO Water'],
      rent: 12500,
      deposit: 20000,
      maintenance_fee: 0,
      address: '88, 1st Cross, 5th Block, Koramangala',
      locality: 'Koramangala',
      city: 'Bengaluru',
      pincode: '560095',
      lat: 12.9352,
      lng: 77.6245,
      available_from: '2026-12-20',
      status: 'APPROVED',
      last_confirmed_at: twoDaysAgo,
      sharing_type: 'double',
      gender_preference: 'coed',
      meals_included: 1,
      curfew_time: 'No curfew (biometric entry)',
      beds_available: 4,
      total_beds: 24,
      attached_bathroom: 1,
      lease_duration_months: 6,
      lock_in_months: 1,
      lease_type: null,
      lease_amount: null,
      video_tour_url: 'https://www.youtube.com/embed/ScMzIvxBSi4',
      images: [
        { url: seedImages.pg, room_label: 'Common Lounge & Dining', caption: 'Warm sunlit co-living dining and hangout zone', phash: 'f601234566666661' },
        { url: seedImages.hostel, room_label: 'Double Sharing Room', caption: 'Two single beds, study desks & wardrobes', phash: 'f601234566666662' },
        { url: seedImages.bedroom, room_label: 'Private Room Option', caption: 'Optional single occupancy room', phash: 'f601234566666663' },
      ],
      predicted_rent: 14000,
      range_low: 12000,
      range_high: 16000,
      rent_label: 'fair',
      dup_status: 'clear',
      dup_score: 0.09,
    },
    {
      id: 'prop-bell-women-pg',
      owner_id: ids.owner2,
      title: 'SafeHaven Women’s PG near Ecospace',
      description: 'Premium women-only PG just 400m from RMZ Ecospace, Bellandur. Biometric access, female warden 24/7, CCTV monitoring, freshly cooked 3-time meals, high-speed WiFi, attached bath, and spotless rooms.',
      property_type: 'pg',
      listing_mode: 'sharing',
      bhk: 1,
      area_sqft: 210,
      floor: 3,
      total_floors: 5,
      age_years: 2,
      furnishing: 'furnished',
      amenities: ['WiFi', 'Meals Included', 'CCTV', 'Biometric Entry', 'Housekeeping', 'Lift', 'Power Backup', 'Laundry'],
      rent: 11000,
      deposit: 18000,
      maintenance_fee: 0,
      address: '15, Green Glen Layout, Bellandur',
      locality: 'Bellandur',
      city: 'Bengaluru',
      pincode: '560103',
      lat: 12.9279,
      lng: 77.6762,
      available_from: '2026-12-21',
      status: 'APPROVED',
      last_confirmed_at: twoDaysAgo,
      sharing_type: 'double',
      gender_preference: 'female',
      meals_included: 1,
      curfew_time: '11:00 PM (late entry with app notice)',
      beds_available: 3,
      total_beds: 18,
      attached_bathroom: 1,
      lease_duration_months: 6,
      lock_in_months: 1,
      lease_type: null,
      lease_amount: null,
      video_tour_url: null,
      images: [
        { url: seedImages.pg, room_label: 'Dining Lounge', caption: 'Homely common dining hall with fresh meals', phash: '1122334455667701' },
        { url: seedImages.bedroom, room_label: 'Bedroom', caption: 'Clean furnished bedroom with natural light', phash: '1122334455667702' },
        { url: seedImages.hostel, room_label: 'Twin Sharing Suite', caption: 'Individual desks and lockable wardrobes', phash: '1122334455667703' },
      ],
      predicted_rent: 12500,
      range_low: 10800,
      range_high: 14200,
      rent_label: 'fair',
      dup_status: 'clear',
      dup_score: 0.06,
    },
    {
      id: 'prop-btm-hostel',
      owner_id: ids.owner2,
      title: 'ScholarStay Student Hostel — BTM 2nd Stage',
      description: 'Dedicated student hostel close to coaching hubs, metro feeder buses, and libraries. Quiet study-friendly environment, ergonomic study desks, high-speed WiFi, filtered drinking water, and daily cleaning.',
      property_type: 'hostel',
      listing_mode: 'sharing',
      bhk: 1,
      area_sqft: 190,
      floor: 2,
      total_floors: 4,
      age_years: 2,
      furnishing: 'furnished',
      amenities: ['WiFi', 'Study Desk', 'Meals Included', 'RO Water', 'CCTV', 'Power Backup', 'Laundry', 'Bike Parking'],
      rent: 8500,
      deposit: 12000,
      maintenance_fee: 0,
      address: '56, 7th Cross, 2nd Stage, BTM Layout',
      locality: 'BTM Layout',
      city: 'Bengaluru',
      pincode: '560076',
      lat: 12.9166,
      lng: 77.6101,
      available_from: '2026-12-20',
      status: 'APPROVED',
      last_confirmed_at: twoDaysAgo,
      sharing_type: 'double',
      gender_preference: 'male',
      meals_included: 1,
      curfew_time: '11:30 PM',
      beds_available: 6,
      total_beds: 32,
      attached_bathroom: 1,
      lease_duration_months: 6,
      lock_in_months: 1,
      lease_type: null,
      lease_amount: null,
      video_tour_url: null,
      images: [
        { url: seedImages.hostel, room_label: 'Student Twin Room', caption: 'Two tidy single beds with dedicated study desks', phash: '2233445566778801' },
        { url: seedImages.pg, room_label: 'Common Study & Dining', caption: 'Bright common dining and group study lounge', phash: '2233445566778802' },
        { url: seedImages.kitchen, room_label: 'Pantry', caption: 'Clean shared pantry area for evening snacks', phash: '2233445566778803' },
      ],
      predicted_rent: 10500,
      range_low: 9000,
      range_high: 12000,
      rent_label: 'below_market',
      dup_status: 'clear',
      dup_score: 0.04,
    },
    {
      id: 'prop-ecity-hostel',
      owner_id: ids.owner2,
      title: 'CampusHub Co-Ed Hostel — Electronic City Phase 1',
      description: 'Budget-friendly hostel for interns and IT freshers walking distance from Infosys Gate 2. Offers triple sharing and double sharing beds, shuttle pickup point, fiber WiFi, and mess facility.',
      property_type: 'hostel',
      listing_mode: 'sharing',
      bhk: 1,
      area_sqft: 180,
      floor: 1,
      total_floors: 4,
      age_years: 4,
      furnishing: 'furnished',
      amenities: ['WiFi', 'Meals Included', 'Parking', 'CCTV', 'Power Backup', 'RO Water', 'Housekeeping'],
      rent: 7000,
      deposit: 10000,
      maintenance_fee: 0,
      address: '102, Neeladri Road, Electronic City Phase 1',
      locality: 'Electronic City',
      city: 'Bengaluru',
      pincode: '560100',
      lat: 12.8452,
      lng: 77.6602,
      available_from: '2026-12-20',
      status: 'APPROVED',
      last_confirmed_at: fourDaysAgo,
      sharing_type: 'triple',
      gender_preference: 'coed',
      meals_included: 1,
      curfew_time: 'No curfew',
      beds_available: 9,
      total_beds: 40,
      attached_bathroom: 0,
      lease_duration_months: 3,
      lock_in_months: 1,
      lease_type: null,
      lease_amount: null,
      video_tour_url: null,
      images: [
        { url: seedImages.hostel, room_label: 'Hostel Bedroom', caption: 'Ventilated sharing room with desks', phash: '3344556677889901' },
        { url: seedImages.pg, room_label: 'Mess & Lounge', caption: 'Community lounge with TV and dining', phash: '3344556677889902' },
        { url: seedImages.bedroom, room_label: 'Upgrade Room', caption: 'Premium double-sharing upgrade available', phash: '3344556677889903' },
      ],
      predicted_rent: 7500,
      range_low: 6500,
      range_high: 8500,
      rent_label: 'fair',
      dup_status: 'clear',
      dup_score: 0.07,
    },
    {
      id: 'prop-wf-lease-res',
      owner_id: ids.owner1,
      title: 'Long-Term 3BHK Residential Lease — Whitefield',
      description: 'Direct owner long-term lease (24–36 months) available in a gated community near ITPL Whitefield. Zero monthly rent during lease term with refundable lump-sum lease amount option (₹14,00,000) OR ₹45,000/mo corporate lease. Clubhouse, gym & 2 covered parking slots included.',
      property_type: 'lease',
      listing_mode: 'lease',
      bhk: 3,
      area_sqft: 1720,
      floor: 6,
      total_floors: 12,
      age_years: 3,
      furnishing: 'semi_furnished',
      amenities: ['Lift', 'Parking', 'Gym', 'Pool', 'Power Backup', 'Security', 'Clubhouse', 'Balcony'],
      rent: 45000,
      deposit: 250000,
      maintenance_fee: 4800,
      address: 'Tower B, 604, Prestige Palm Enclave, Whitefield',
      locality: 'Whitefield',
      city: 'Bengaluru',
      pincode: '560066',
      lat: 12.9698,
      lng: 77.7499,
      available_from: '2027-01-05',
      status: 'APPROVED',
      last_confirmed_at: twoDaysAgo,
      sharing_type: 'entire',
      gender_preference: 'any',
      meals_included: 0,
      curfew_time: null,
      beds_available: null,
      total_beds: null,
      attached_bathroom: 1,
      lease_duration_months: 24,
      lock_in_months: 12,
      lease_type: 'residential_lease',
      lease_amount: 1400000,
      video_tour_url: 'https://www.youtube.com/embed/ScMzIvxBSi4',
      images: [
        { url: seedImages.living, room_label: 'Living Room', caption: 'Expansive living area with balcony doors', phash: '4455667788990001' },
        { url: seedImages.kitchen, room_label: 'Modular Kitchen', caption: 'Full modular kitchen with chimney', phash: '4455667788990002' },
        { url: seedImages.bedroom, room_label: 'Master Suite', caption: 'Large master bedroom overlooking greens', phash: '4455667788990003' },
      ],
      predicted_rent: 44000,
      range_low: 39000,
      range_high: 49000,
      rent_label: 'fair',
      dup_status: 'clear',
      dup_score: 0.05,
    },
    {
      id: 'prop-heb-lease-comm',
      owner_id: ids.owner1,
      title: 'Commercial Studio Office Lease — Hebbal Outer Ring',
      description: 'Open-plan glass-walled commercial studio space ideal for startups, design studios, or consultancy teams (15–25 seats). Features conference cabin, linear LED lighting, elevator access, DG power backup, and dedicated parking near Manyata Tech Park.',
      property_type: 'lease',
      listing_mode: 'lease',
      bhk: 1,
      area_sqft: 1800,
      floor: 4,
      total_floors: 8,
      age_years: 2,
      furnishing: 'unfurnished',
      amenities: ['Lift', 'Parking', 'Power Backup', 'Security', 'CCTV', 'Fiber Ready', 'Conference Cabin'],
      rent: 88000,
      deposit: 500000,
      maintenance_fee: 9000,
      address: 'Floor 4, NorthGate Square, Hebbal',
      locality: 'Hebbal',
      city: 'Bengaluru',
      pincode: '560024',
      lat: 13.0358,
      lng: 77.5970,
      available_from: '2027-01-10',
      status: 'APPROVED',
      last_confirmed_at: twoDaysAgo,
      sharing_type: 'entire',
      gender_preference: 'any',
      meals_included: 0,
      curfew_time: null,
      beds_available: null,
      total_beds: null,
      attached_bathroom: 1,
      lease_duration_months: 36,
      lock_in_months: 12,
      lease_type: 'commercial_lease',
      lease_amount: 3200000,
      video_tour_url: null,
      images: [
        { url: seedImages.office, room_label: 'Main Workspace', caption: 'Floor-to-ceiling glass studio floor', phash: '5566778899001101' },
        { url: seedImages.living, room_label: 'Reception / Lounge', caption: 'Bright client waiting area option', phash: '5566778899001102' },
        { url: seedImages.kitchen, room_label: 'Breakout Pantry', caption: 'Space ready for coffee bar setup', phash: '5566778899001103' },
      ],
      predicted_rent: 82000,
      range_low: 72000,
      range_high: 92000,
      rent_label: 'fair',
      dup_status: 'clear',
      dup_score: 0.03,
    },
    // Pending duplicate review listing (for Admin side-by-side duplicate queue!)
    {
      id: 'prop-dup-candidate',
      owner_id: ids.owner1,
      title: 'Bright 2BHK Flat near 100ft Road Indiranagar',
      description: 'Corner 2BHK apartment with balcony, modular kitchen, covered car parking. 5 mins walk to Indiranagar Metro. Listed directly.',
      property_type: 'apartment',
      listing_mode: 'rent',
      bhk: 2,
      area_sqft: 1175,
      floor: 3,
      total_floors: 5,
      age_years: 3,
      furnishing: 'furnished',
      amenities: ['WiFi', 'Parking', 'Lift', 'Power Backup', 'Balcony'],
      rent: 39000,
      deposit: 150000,
      maintenance_fee: 3200,
      address: '42, 12th Main Rd, HAL 2nd Stage, Indiranagar',
      locality: 'Indiranagar',
      city: 'Bengaluru',
      pincode: '560038',
      lat: 12.9720,
      lng: 77.6413,
      available_from: '2026-12-28',
      status: 'pending_duplicate_review',
      last_confirmed_at: null,
      sharing_type: 'entire',
      gender_preference: 'any',
      meals_included: 0,
      curfew_time: null,
      beds_available: null,
      total_beds: null,
      attached_bathroom: 1,
      lease_duration_months: 11,
      lock_in_months: 6,
      lease_type: null,
      lease_amount: null,
      video_tour_url: null,
      images: [
        { url: seedImages.living, room_label: 'Living Room', caption: 'Living room view', phash: 'a1b2c3d4e5f60111' },
      ],
      predicted_rent: 37500,
      range_low: 33000,
      range_high: 42000,
      rent_label: 'fair',
      dup_status: 'possible_duplicate',
      dup_score: 0.78,
      matched_property_id: 'prop-ind-2bhk',
    },
    // Pending verification listing (for Admin verification queue!)
    {
      id: 'prop-pending-jp',
      owner_id: ids.owner3,
      title: '2BHK Corner House — JP Nagar 6th Phase',
      description: 'Clean semi-furnished house near Sarakki lake with good ventilation, dedicated two-wheeler parking, and water purifier. Awaiting owner & document approval.',
      property_type: 'house',
      listing_mode: 'rent',
      bhk: 2,
      area_sqft: 1100,
      floor: 1,
      total_floors: 2,
      age_years: 5,
      furnishing: 'semi_furnished',
      amenities: ['Parking', 'RO Water', 'Balcony', '24x7 Water'],
      rent: 26000,
      deposit: 100000,
      maintenance_fee: 1000,
      address: '77, 15th Cross, 6th Phase, JP Nagar',
      locality: 'JP Nagar',
      city: 'Bengaluru',
      pincode: '560078',
      lat: 12.9063,
      lng: 77.5857,
      available_from: '2027-01-01',
      status: 'PENDING_VERIFICATION',
      last_confirmed_at: nowIso,
      sharing_type: 'entire',
      gender_preference: 'any',
      meals_included: 0,
      curfew_time: null,
      beds_available: null,
      total_beds: null,
      attached_bathroom: 1,
      lease_duration_months: 11,
      lock_in_months: 6,
      lease_type: null,
      lease_amount: null,
      video_tour_url: null,
      images: [
        { url: seedImages.living, room_label: 'Living Room', caption: 'Living hall', phash: '6677889900112201' },
        { url: seedImages.kitchen, room_label: 'Kitchen', caption: 'Kitchen counter', phash: '6677889900112202' },
        { url: seedImages.bedroom, room_label: 'Bedroom', caption: 'Main bedroom', phash: '6677889900112203' },
      ],
      predicted_rent: 26500,
      range_low: 23000,
      range_high: 30000,
      rent_label: 'fair',
      dup_status: 'clear',
      dup_score: 0.1,
    },
  ];

  const insertProp = db.prepare(`
    INSERT INTO properties (
      id, owner_id, title, description, property_type, listing_mode, bhk, area_sqft,
      floor, total_floors, age_years, furnishing, amenities, rent, deposit, maintenance_fee,
      address, locality, city, pincode, lat, lng, available_from, status, version,
      last_confirmed_at, sharing_type, gender_preference, meals_included, curfew_time,
      beds_available, total_beds, attached_bathroom, lease_duration_months, lock_in_months,
      lease_type, lease_amount, video_tour_url, virtual_tour_rooms, is_demo
    ) VALUES (
      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1,
      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1
    )
  `);

  const insertImg = db.prepare(`
    INSERT INTO property_images (id, property_id, object_key, url, caption, room_label, sort_order, is_cover, phash, mime_type, size_bytes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'image/jpeg', 600000)
  `);

  const insertDoc = db.prepare(`
    INSERT INTO property_documents (id, property_id, owner_id, doc_type, object_key, original_name, mime_type, size_bytes, status)
    VALUES (?, ?, ?, 'tax_receipt', ?, 'property-tax-receipt-demo.txt', 'text/plain', 220, ?)
  `);

  const insertOwnership = db.prepare(`
    INSERT INTO ownership_verifications (id, property_id, owner_id, document_id, status, reviewed_by, reviewed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  for (const p of properties) {
    const virtualRooms = p.images.map((img) => ({
      label: img.room_label,
      image_url: img.url,
      caption: img.caption,
    }));

    insertProp.run(
      p.id, p.owner_id, p.title, p.description, p.property_type, p.listing_mode, p.bhk, p.area_sqft,
      p.floor, p.total_floors, p.age_years, p.furnishing, JSON.stringify(p.amenities), p.rent, p.deposit, p.maintenance_fee,
      p.address, p.locality, p.city, p.pincode, p.lat, p.lng, p.available_from, p.status,
      p.last_confirmed_at, p.sharing_type, p.gender_preference, p.meals_included, p.curfew_time,
      p.beds_available, p.total_beds, p.attached_bathroom, p.lease_duration_months, p.lock_in_months,
      p.lease_type, p.lease_amount, p.video_tour_url, JSON.stringify(virtualRooms)
    );

    p.images.forEach((img, idx) => {
      insertImg.run(uuidv4(), p.id, img.url, img.url, img.caption, img.room_label, idx, idx === 0 ? 1 : 0, img.phash);
    });

    const isApproved = p.status === 'APPROVED';
    const docId = `doc-${p.id}`;
    insertDoc.run(docId, p.id, p.owner_id, demoDocKey, isApproved ? 'APPROVED' : 'PENDING');
    insertOwnership.run(
      `ownv-${p.id}`,
      p.id,
      p.owner_id,
      docId,
      isApproved ? 'APPROVED' : 'PENDING',
      isApproved ? ids.admin : null,
      isApproved ? twoDaysAgo : null
    );

    db.prepare(`
      INSERT INTO property_verifications (
        id, property_id, owner_id, property_address, property_type, representative_name,
        representative_email, representative_mobile, document_ids_json, photo_count,
        status, submitted_at, reviewed_by, reviewed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', '-10 days'), ?, ?)
    `).run(
      `pv-demo-${p.id}`, p.id, p.owner_id, p.address, p.property_type,
      p.owner_id === ids.owner1 ? 'Rajesh Kumar' : p.owner_id === ids.owner2 ? 'Priya Nair' : 'Suresh Reddy',
      p.owner_id === ids.owner1 ? 'rajesh@owner.local' : p.owner_id === ids.owner2 ? 'priya@owner.local' : 'suresh@owner.local',
      null, JSON.stringify([docId]), p.images.length,
      isApproved ? 'APPROVED' : 'PENDING_VERIFICATION', isApproved ? ids.admin : null, isApproved ? twoDaysAgo : null
    );

    // Fair rent estimate
    db.prepare(`
      INSERT INTO rent_estimates (id, property_id, predicted_rent, range_low, range_high, label, model_version, input_snapshot_json)
      VALUES (?, ?, ?, ?, ?, ?, 'rent-xgb-v1.2', ?)
    `).run(
      uuidv4(),
      p.id,
      p.predicted_rent,
      p.range_low,
      p.range_high,
      p.rent_label,
      JSON.stringify({ locality: p.locality, property_type: p.property_type, bhk: p.bhk, area_sqft: p.area_sqft })
    );

    // Duplicate detection result
    const matchesJson = p.matched_property_id
      ? JSON.stringify([{
          property_id: p.matched_property_id,
          title: 'Sunlit 2BHK Apartment near 100ft Road',
          locality: 'Indiranagar',
          image_hash_sim: 1.0,
          embedding_sim: 0.72,
          text_sim: 0.62,
          address_match: 0.96,
          combined_score: 0.78,
        }])
      : '[]';

    db.prepare(`
      INSERT INTO duplicate_detection_results (id, property_id, status, score, matched_property_id, matches_json, model_version)
      VALUES (?, ?, ?, ?, ?, ?, 'dup-hybrid-v1.1')
    `).run(`dup-${p.id}`, p.id, p.dup_status, p.dup_score, p.matched_property_id || null, matchesJson);

    // Trust Score & QR
    calculateAndSaveTrustScore(p.id, 'initial_seed');
    if (p.status === 'APPROVED') {
      ensureQrForProperty(p.id);
    }

    // Availability check
    if (p.status === 'APPROVED') {
      db.prepare(`
        INSERT INTO availability_checks (id, property_id, owner_id, response, due_at, responded_at, notes)
        VALUES (?, ?, ?, 'still_available', ?, ?, 'Confirmed via owner dashboard')
      `).run(uuidv4(), p.id, p.owner_id, new Date(Date.now() + 5 * 86400000).toISOString(), p.last_confirmed_at);
    }
  }

  // Seed Ratings & Reviews
  const insertRating = db.prepare(`
    INSERT INTO property_ratings (id, property_id, user_id, rating, title, review_text, owner_reply, replied_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertRating.run(uuidv4(), 'prop-ind-2bhk', ids.tenant1, 5, 'Genuinely verified & super bright', 'Visited via the booked video tour first and it matched every single photo! Zero brokerage and Rajesh responded promptly.', 'Thank you Ananya! Glad the transparent trust score helped you feel confident.', twoDaysAgo);
  insertRating.run(uuidv4(), 'prop-ind-2bhk', ids.tenant2, 4, 'Great location near metro', 'Clean building, peaceful street, and fair rent for Indiranagar. Covered parking is a huge plus.', null, null);
  insertRating.run(uuidv4(), 'prop-kora-pg', ids.tenant2, 5, 'Best co-living PG in Koramangala', 'Home-style meals, fast WiFi, and spotless lounge area. The QR code at the gate verified everything instantly!', 'Thanks Karthik! Always happy to host you.', twoDaysAgo);
  insertRating.run(uuidv4(), 'prop-btm-hostel', ids.tenant2, 5, 'Ideal quiet study hostel', 'Very affordable with study desks, reliable WiFi, and friendly management.', null, null);
  insertRating.run(uuidv4(), 'prop-wf-lease-res', ids.tenant1, 5, 'Transparent lease paperwork', 'Appreciated seeing the verified ownership proof status and clear 24-month lock-in terms upfront.', null, null);
  insertRating.run(uuidv4(), 'prop-bell-women-pg', ids.tenant1, 5, 'Very safe & clean women’s PG', 'Biometric entry and CCTV give great peace of mind for late office hours.', null, null);

  // Recalculate rating caches
  const ratedProps = db.prepare(`SELECT property_id, ROUND(AVG(rating), 1) as avg_r, COUNT(*) as cnt FROM property_ratings GROUP BY property_id`).all() as any[];
  for (const r of ratedProps) {
    db.prepare(`UPDATE properties SET avg_rating = ?, review_count = ? WHERE id = ?`).run(r.avg_r, r.cnt, r.property_id);
  }

  // Seed Public Comments / Q&A
  const c1 = 'comment-01';
  db.prepare(`INSERT INTO property_comments (id, property_id, user_id, body) VALUES (?, ?, ?, ?)`)
    .run(c1, 'prop-ind-2bhk', ids.tenant1, 'Is EV car charging available in the covered parking slot?');
  db.prepare(`INSERT INTO property_comments (id, property_id, user_id, parent_id, body) VALUES (?, ?, ?, ?, ?)`)
    .run(uuidv4(), 'prop-ind-2bhk', ids.owner1, c1, 'Yes! A 15A EV charging point can be activated on the dedicated meter at actuals.');
  db.prepare(`INSERT INTO property_comments (id, property_id, user_id, body) VALUES (?, ?, ?, ?)`)
    .run(uuidv4(), 'prop-kora-pg', ids.tenant2, 'Are weekend breakfast timings extended past 9 AM?');
  db.prepare(`INSERT INTO property_comments (id, property_id, user_id, body) VALUES (?, ?, ?, ?)`)
    .run(uuidv4(), 'prop-wf-lease-res', ids.tenant1, 'Is the ₹14L lump-sum lease fully refundable with a registered agreement?');

  // Seed Chat Thread between Tenant and Owner
  const threadId = 'thread-01';
  db.prepare(`INSERT INTO chat_threads (id, property_id, tenant_id, owner_id, last_message_at) VALUES (?, ?, ?, ?, ?)`)
    .run(threadId, 'prop-ind-2bhk', ids.tenant1, ids.owner1, nowIso);
  db.prepare(`INSERT INTO chat_messages (id, thread_id, sender_id, body, is_read) VALUES (?, ?, ?, ?, 1)`)
    .run(uuidv4(), threadId, ids.tenant1, 'Hi Rajesh, I loved the sunlit 2BHK in Indiranagar! Is it available for move-in on Dec 25?');
  db.prepare(`INSERT INTO chat_messages (id, thread_id, sender_id, body, is_read) VALUES (?, ?, ?, ?, 1)`)
    .run(uuidv4(), threadId, ids.owner1, 'Hi Ananya! Yes, it is freshly available from Dec 25. Feel free to book a video or in-person house tour right from the listing.');
  db.prepare(`INSERT INTO chat_messages (id, thread_id, sender_id, body, is_read) VALUES (?, ?, ?, ?, 0)`)
    .run(uuidv4(), threadId, ids.tenant1, 'Perfect! I just submitted a tour request for Saturday morning.');

  // Second chat thread for PG
  const thread2 = 'thread-02';
  db.prepare(`INSERT INTO chat_threads (id, property_id, tenant_id, owner_id, last_message_at) VALUES (?, ?, ?, ?, ?)`)
    .run(thread2, 'prop-kora-pg', ids.tenant2, ids.owner2, fourDaysAgo);
  db.prepare(`INSERT INTO chat_messages (id, thread_id, sender_id, body, is_read) VALUES (?, ?, ?, ?, 1)`)
    .run(uuidv4(), thread2, ids.tenant2, 'Hi Priya, are double-sharing rooms with attached bath available next week?');
  db.prepare(`INSERT INTO chat_messages (id, thread_id, sender_id, body, is_read) VALUES (?, ?, ?, ?, 0)`)
    .run(uuidv4(), thread2, ids.owner2, 'Yes Karthik, 4 beds are open in 2nd-floor double sharing with meals included!');

  // Seed House Tour Bookings
  db.prepare(`
    INSERT INTO tour_bookings (id, property_id, tenant_id, owner_id, tour_type, scheduled_date, scheduled_slot, notes, status, owner_response)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(uuidv4(), 'prop-ind-2bhk', ids.tenant1, ids.owner1, 'in_person', '2026-12-23', '10:30 AM - 11:00 AM', 'Would love to check balcony sunlight and parking spot.', 'pending', null);
  db.prepare(`
    INSERT INTO tour_bookings (id, property_id, tenant_id, owner_id, tour_type, scheduled_date, scheduled_slot, notes, status, owner_response)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(uuidv4(), 'prop-kora-pg', ids.tenant2, ids.owner2, 'video_call', '2026-12-22', '05:00 PM - 05:30 PM', 'Quick walkthrough of dining area and room.', 'confirmed', 'Confirmed! Google Meet link shared via chat before slot.');

  // Seed Shortlist & Enquiry
  db.prepare(`INSERT INTO shortlists (id, tenant_id, property_id) VALUES (?, ?, ?)`).run(uuidv4(), ids.tenant1, 'prop-ind-2bhk');
  db.prepare(`INSERT INTO shortlists (id, tenant_id, property_id) VALUES (?, ?, ?)`).run(uuidv4(), ids.tenant1, 'prop-wf-lease-res');
  db.prepare(`INSERT INTO enquiries (id, property_id, tenant_id, owner_id, message, preferred_contact_time, status) VALUES (?, ?, ?, ?, ?, ?, 'new')`)
    .run(uuidv4(), 'prop-ind-2bhk', ids.tenant1, ids.owner1, 'Interested in a 11-month agreement starting Dec 25.', 'Evenings 6–8 PM');

  // Seed 1 Open Tenant Report (so Admin Report Queue has a live item!)
  db.prepare(`
    INSERT INTO property_reports (id, property_id, reporter_id, reason, notes, status)
    VALUES (?, ?, ?, 'wrong_details', 'Please double-check whether visitor bike parking is included at night.', 'open')
  `).run('rep-demo-01', 'prop-ecity-hostel', ids.tenant2);

  // Notifications
  db.prepare(`INSERT INTO notifications (id, user_id, title, body, type, link_url) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(uuidv4(), ids.owner1, 'New Chat Message', 'Ananya Sharma sent a message about Sunlit 2BHK Apartment.', 'message', '/messages');
  db.prepare(`INSERT INTO notifications (id, user_id, title, body, type, link_url) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(uuidv4(), ids.owner1, 'Duplicate Screening Alert', 'Bright 2BHK Flat near 100ft Road was flagged (78% similarity) for admin review.', 'warning', '/owner/dashboard');
  db.prepare(`INSERT INTO notifications (id, user_id, title, body, type, link_url) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(uuidv4(), ids.tenant2, 'Tour Confirmed', 'Priya Nair confirmed your video tour for UrbanNest Co-Living PG.', 'success', '/tenant/dashboard');

  // Audit Log
  db.prepare(`
    INSERT INTO audit_logs (id, actor_id, actor_role, action, entity_type, entity_id, after_json, ip_address)
    VALUES (?, ?, 'admin', 'SEED_INITIALIZED', 'system', 'rentplus-pilot', ?, '127.0.0.1')
  `).run(uuidv4(), ids.admin, JSON.stringify({ properties: properties.length, note: 'SQLite pilot database seeded' }));

  console.log(`Seed complete! Loaded ${properties.length} properties across houses, apartments, studios, hostels, PGs, and lease listings.`);
  console.log('LOCAL DEMO ADMIN CREDENTIAL (generated for this seed only — not stored in source):');
  console.log(`  admin@rentplus.local / ${adminPlain}`);
  console.log('Local demo tenant/owner: ananya@tenant.local / Tenant@123, rajesh@owner.local / Owner@123');
  console.log('Demo data only: no real email/SMS verification, government ID check, or Aadhaar/PAN data is used.');
}

// Run when invoked directly via `npm run seed`
const isDirectRun = process.argv[1] && process.argv[1].includes('seed');
if (isDirectRun) {
  runSeed()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    });
}
