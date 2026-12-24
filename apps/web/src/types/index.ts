export type UserRole = 'owner' | 'tenant' | 'admin';

export type KycStatus =
  | 'NOT_SUBMITTED'
  | 'PENDING'
  | 'UNDER_REVIEW'
  | 'VERIFIED'
  | 'REJECTED'
  | 'RESUBMISSION_REQUIRED';

export type PropertyStatus =
  | 'DRAFT'
  | 'PENDING_VERIFICATION'
  | 'UNDER_REVIEW'
  | 'APPROVED'
  | 'REJECTED'
  | 'SUSPENDED'
  | 'RENTED'
  | 'UNPUBLISHED';

export type PropertyType = 'house' | 'apartment' | 'villa' | 'studio' | 'hostel' | 'pg' | 'lease';

export interface User {
  id: string;
  role: UserRole;
  name: string;
  email: string | null;
  mobile: string | null;
  status: 'active' | 'suspended';
  avatar_url?: string | null;
  email_verified?: boolean;
  mobile_verified?: boolean;
  mfa_enabled?: boolean;
  kyc_status?: KycStatus | null;
  profile?: {
    kyc_status?: KycStatus;
    kyc_provider_ref?: string | null;
    kyc_reviewed_at?: string | null;
    kyc_verification_method?: string | null;
    rejection_reason?: string | null;
    legal_name?: string | null;
    company_name?: string | null;
    bio?: string | null;
    response_rate?: number;
    occupation?: string | null;
    preferred_city?: string | null;
  } | null;
}

export interface TrustFactor {
  key: string;
  label: string;
  weight: number;
  points: number;
  status: 'good' | 'warn' | 'bad' | 'neutral';
  explanation: string;
}

export interface PropertyImage {
  id: string;
  url: string;
  caption?: string;
  room_label?: string;
  is_cover?: number;
  sort_order?: number;
}

export interface VirtualTourRoom {
  label: string;
  image_url: string;
  caption?: string;
}

export interface Property {
  id: string;
  owner_id: string;
  title: string;
  description: string;
  property_type: PropertyType;
  listing_mode: 'rent' | 'lease' | 'sharing';
  bhk: number;
  area_sqft: number;
  floor: number;
  total_floors: number;
  age_years: number;
  furnishing: 'furnished' | 'semi_furnished' | 'unfurnished';
  amenities: string[];
  rent: number;
  deposit: number;
  maintenance_fee: number;
  address: string;
  locality: string;
  city: string;
  pincode: string;
  lat: number;
  lng: number;
  available_from: string;
  status: PropertyStatus | string;
  version: number;
  last_confirmed_at?: string | null;
  public_token?: string | null;
  sharing_type?: 'entire' | 'single' | 'double' | 'triple' | 'dorm';
  gender_preference?: 'any' | 'male' | 'female' | 'coed';
  meals_included?: boolean;
  curfew_time?: string | null;
  beds_available?: number | null;
  total_beds?: number | null;
  attached_bathroom?: boolean;
  lease_duration_months?: number | null;
  lock_in_months?: number | null;
  lease_type?: 'residential_lease' | 'commercial_lease' | 'short_term_lease' | null;
  lease_amount?: number | null;
  notice_period_days?: number | null;
  video_tour_url?: string | null;
  virtual_tour_rooms?: VirtualTourRoom[];
  avg_rating: number;
  review_count: number;
  cover_url?: string | null;
  image_count?: number;
  images?: PropertyImage[];
  trust_score?: number;
  trust_explanation?: string;
  trust?: {
    score: number;
    explanation: string;
    factors: TrustFactor[];
    updated_at?: string;
    history?: Array<{ id: string; score: number; trigger_event: string; created_at: string }>;
  };
  rent_label?: 'below_market' | 'fair' | 'above_market';
  predicted_rent?: number;
  range_low?: number;
  range_high?: number;
  rent_estimate?: {
    predicted_rent: number;
    range_low: number;
    range_high: number;
    label: 'below_market' | 'fair' | 'above_market';
    model_version: string;
  } | null;
  owner_name?: string;
  owner_verified?: boolean;
  owner_kyc_status?: KycStatus | string;
  owner?: {
    id: string;
    name: string;
    kyc_status: KycStatus | string;
    verified: boolean;
    company_name?: string | null;
    bio?: string | null;
    response_rate?: number;
    mobile?: string | null;
    email?: string | null;
    contact_revealed?: boolean;
  };
  ownership_verification?: {
    id: string;
    status: string;
    submitted_at: string;
    reviewed_at?: string | null;
    rejection_reason?: string | null;
  } | null;
  duplicate_check?: {
    id: string;
    status: string;
    score: number;
    admin_decision?: string | null;
    matches: any[];
    model_version: string;
  } | null;
  qr?: {
    public_token: string;
    target_url: string;
    scan_count: number;
  } | null;
  documents?: any[];
  is_shortlisted?: boolean;
  distance_m?: number | null;
  google_maps_url: string;
  google_directions_url: string;
  google_embed_url: string;
  new_enquiries?: number;
  pending_tours?: number;
  ownership_status?: string;
  duplicate_status?: string;
  created_at: string;
}

export function formatINR(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) return '₹0';
  return '₹' + Number(amount).toLocaleString('en-IN');
}

export function getTypeBadgeLabel(type: string): string {
  const map: Record<string, string> = {
    house: 'House',
    apartment: 'Apartment',
    villa: 'Villa',
    studio: 'Studio',
    hostel: 'Hostel',
    pg: 'PG / Co-Living',
    lease: 'Lease',
  };
  return map[type] || type;
}

export function getTrustColor(score: number) {
  if (score >= 85) return { bg: 'bg-emerald-50', text: 'text-emerald-700', ring: 'ring-emerald-200', bar: 'bg-emerald-500', label: 'High Trust' };
  if (score >= 65) return { bg: 'bg-amber-50', text: 'text-amber-700', ring: 'ring-amber-200', bar: 'bg-amber-500', label: 'Moderate Trust' };
  return { bg: 'bg-red-50', text: 'text-red-700', ring: 'ring-red-200', bar: 'bg-red-500', label: 'Needs Review' };
}
