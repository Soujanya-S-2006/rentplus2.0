import React from 'react';
import { Link } from 'react-router-dom';
import {
  MapPin,
  ShieldCheck,
  Star,
  ExternalLink,
  Heart,
  Utensils,
  BedDouble,
  CalendarClock,
  TrendingDown,
  Scale,
  TrendingUp,
} from 'lucide-react';
import { Property, formatINR, getTrustColor, getTypeBadgeLabel } from '../types';

interface Props {
  property: Property;
  isShortlisted?: boolean;
  onToggleShortlist?: (id: string) => void;
}

export default function PropertyCard({ property, isShortlisted, onToggleShortlist }: Props) {
  const trustScore = property.trust_score ?? property.trust?.score ?? 0;
  const trustStyle = getTrustColor(trustScore);
  const cover = property.cover_url || property.images?.[0]?.url || '/uploads/seed/living-room.jpg';
  const rentLabel = property.rent_label || property.rent_estimate?.label;

  return (
    <div className="group bg-white rounded-2xl border border-slate-200 shadow-card hover:shadow-elevated hover:-translate-y-0.5 transition-all duration-200 overflow-hidden flex flex-col">
      {/* Image */}
      <div className="relative aspect-[16/10] bg-slate-100 overflow-hidden">
        <Link to={`/properties/${property.id}`} className="block w-full h-full">
          <img
            src={cover}
            alt={property.title}
            loading="lazy"
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
          />
        </Link>

        {/* Top badges */}
        <div className="absolute top-3 left-3 flex flex-wrap gap-1.5">
          <span className="px-2.5 py-1 rounded-full bg-slate-900/85 text-white text-xs font-semibold backdrop-blur-sm">
            {getTypeBadgeLabel(property.property_type)}
          </span>
          {(property.owner_verified || property.owner?.verified) && (
            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-emerald-600 text-white text-xs font-semibold shadow-sm">
              <ShieldCheck className="w-3.5 h-3.5" /> Verified
            </span>
          )}
        </div>

        {/* Shortlist */}
        {onToggleShortlist && (
          <button
            onClick={(e) => {
              e.preventDefault();
              onToggleShortlist(property.id);
            }}
            aria-label="Toggle shortlist"
            className="absolute top-3 right-3 w-8 h-8 rounded-full bg-white/90 hover:bg-white flex items-center justify-center shadow-sm transition-colors"
          >
            <Heart
              className={`w-4 h-4 ${isShortlisted ? 'fill-red-500 text-red-500' : 'text-slate-600'}`}
            />
          </button>
        )}

        {/* Trust score pill */}
        <div className={`absolute bottom-3 left-3 px-2.5 py-1 rounded-full text-xs font-bold flex items-center gap-1.5 shadow-sm ring-1 ${trustStyle.bg} ${trustStyle.text} ${trustStyle.ring}`}>
          <span className={`w-2 h-2 rounded-full ${trustStyle.bar}`} />
          Trust {trustScore}/100
        </div>

        {/* Rating pill */}
        {property.review_count > 0 && (
          <div className="absolute bottom-3 right-3 px-2 py-1 rounded-full bg-slate-900/85 text-white text-xs font-semibold flex items-center gap-1 backdrop-blur-sm">
            <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
            {Number(property.avg_rating).toFixed(1)}
            <span className="text-slate-300 font-normal">({property.review_count})</span>
          </div>
        )}
      </div>

      {/* Body */}
      <div className="p-4 flex flex-col flex-1">
        <div className="flex items-start justify-between gap-2">
          <Link to={`/properties/${property.id}`} className="flex-1">
            <h3 className="font-bold text-slate-900 text-base leading-snug line-clamp-1 group-hover:text-brand-600 transition-colors">
              {property.title}
            </h3>
          </Link>
        </div>

        {/* Clickable Google Maps location */}
        <a
          href={property.google_maps_url}
          target="_blank"
          rel="noopener noreferrer"
          title="Open exact location in Google Maps"
          className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-brand-700 hover:text-brand-800 hover:underline w-fit"
        >
          <MapPin className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate max-w-[210px]">{property.locality}, {property.city}</span>
          <ExternalLink className="w-3 h-3 shrink-0 opacity-70" />
          {property.distance_m !== null && property.distance_m !== undefined && (
            <span className="text-slate-500 no-underline ml-1">({(property.distance_m / 1000).toFixed(1)} km)</span>
          )}
        </a>

        {/* Category-specific meta pills */}
        <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] font-medium text-slate-600">
          {property.property_type === 'pg' || property.property_type === 'hostel' ? (
            <>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 capitalize">
                <BedDouble className="w-3 h-3 text-slate-500" />
                {property.sharing_type} sharing
              </span>
              {property.beds_available !== null && property.beds_available !== undefined && (
                <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700">
                  {property.beds_available} beds open
                </span>
              )}
              {property.meals_included && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700">
                  <Utensils className="w-3 h-3" /> Meals
                </span>
              )}
              {property.gender_preference && property.gender_preference !== 'any' && (
                <span className="px-2 py-0.5 rounded-md bg-purple-50 text-purple-700 capitalize">
                  {property.gender_preference}
                </span>
              )}
            </>
          ) : property.property_type === 'lease' ? (
            <>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700">
                <CalendarClock className="w-3 h-3" />
                {property.lease_duration_months || 24} mo lease
              </span>
              <span className="px-2 py-0.5 rounded-md bg-slate-100">{property.area_sqft} sq ft</span>
              {property.lease_amount ? (
                <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-800">
                  Lump-sum {formatINR(property.lease_amount)}
                </span>
              ) : null}
            </>
          ) : (
            <>
              <span className="px-2 py-0.5 rounded-md bg-slate-100">{property.bhk} BHK</span>
              <span className="px-2 py-0.5 rounded-md bg-slate-100">{property.area_sqft} sq ft</span>
              <span className="px-2 py-0.5 rounded-md bg-slate-100 capitalize">
                {property.furnishing.replace('_', ' ')}
              </span>
            </>
          )}
        </div>

        {/* Footer price + fair rent badge */}
        <div className="mt-auto pt-4 flex items-end justify-between border-t border-slate-100">
          <div>
            <p className="text-lg font-extrabold text-slate-900 leading-none">
              {formatINR(property.rent)}
              <span className="text-xs font-medium text-slate-500">/mo</span>
            </p>
            <p className="text-[11px] text-slate-500 mt-1">
              Deposit {formatINR(property.deposit)}
            </p>
          </div>

          {rentLabel && (
            <span
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold ${
                rentLabel === 'below_market'
                  ? 'bg-emerald-50 text-emerald-700'
                  : rentLabel === 'above_market'
                    ? 'bg-amber-50 text-amber-700'
                    : 'bg-blue-50 text-blue-700'
              }`}
            >
              {rentLabel === 'below_market' && <TrendingDown className="w-3 h-3" />}
              {rentLabel === 'fair' && <Scale className="w-3 h-3" />}
              {rentLabel === 'above_market' && <TrendingUp className="w-3 h-3" />}
              {rentLabel === 'below_market' ? 'Below Market' : rentLabel === 'above_market' ? 'Above Avg' : 'Fair Rent'}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
