import React, { useState, useEffect, useCallback } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { Search, SlidersHorizontal, List, Map as MapIcon, X, RotateCcw } from 'lucide-react';
import { api } from '../api/client';
import { Property } from '../types';
import PropertyCard from '../components/PropertyCard';
import MapPanel from '../components/MapPanel';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

const TYPE_OPTIONS = [
  { value: 'all', label: 'All' },
  { value: 'house', label: 'House' },
  { value: 'apartment', label: 'Apartment' },
  { value: 'studio', label: 'Studio' },
  { value: 'hostel', label: 'Hostel' },
  { value: 'pg', label: 'PG' },
  { value: 'lease', label: 'Lease' },
];

export default function SearchPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const toast = useToast();

  const [view, setView] = useState<'list' | 'map'>('list');
  const [items, setItems] = useState<Property[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [shortlistedIds, setShortlistedIds] = useState<Set<string>>(new Set());
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  const [q, setQ] = useState(searchParams.get('q') || '');
  const [type, setType] = useState(searchParams.get('type') || 'all');
  const [minRent, setMinRent] = useState(searchParams.get('minRent') || '');
  const [maxRent, setMaxRent] = useState(searchParams.get('maxRent') || '');
  const [bhk, setBhk] = useState(searchParams.get('bhk') || '');
  const [furnishing, setFurnishing] = useState(searchParams.get('furnishing') || 'all');
  const [gender, setGender] = useState(searchParams.get('gender') || 'all');
  const [meals, setMeals] = useState(searchParams.get('meals') === 'true');
  const [verifiedOnly, setVerifiedOnly] = useState(searchParams.get('verifiedOnly') === 'true');
  const [minTrust, setMinTrust] = useState(Number(searchParams.get('minTrust') || 0));
  const [sort, setSort] = useState(searchParams.get('sort') || 'trust_desc');

  // Sync URL query params if navigated via navbar links
  useEffect(() => {
    setQ(searchParams.get('q') || '');
    setType(searchParams.get('type') || 'all');
    if (searchParams.get('minTrust')) setMinTrust(Number(searchParams.get('minTrust')));
  }, [searchParams]);

  const fetchResults = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params: Record<string, string> = { sort, limit: '50' };
      if (q.trim()) params.q = q.trim();
      if (type && type !== 'all') params.type = type;
      if (minRent) params.minRent = minRent;
      if (maxRent) params.maxRent = maxRent;
      if (bhk) params.bhk = bhk;
      if (furnishing !== 'all') params.furnishing = furnishing;
      if (gender !== 'all') params.gender = gender;
      if (meals) params.meals = 'true';
      if (verifiedOnly) params.verifiedOnly = 'true';
      if (minTrust > 0) params.minTrust = String(minTrust);

      const res = await api.get('/search/properties', { params });
      setItems(res.data.data.items || []);
      setTotal(res.data.data.pagination?.total || 0);
    } catch {
      setError('Failed to fetch listings. Please verify the API server is running.');
    } finally {
      setLoading(false);
    }
  }, [q, type, minRent, maxRent, bhk, furnishing, gender, meals, verifiedOnly, minTrust, sort]);

  useEffect(() => {
    fetchResults();
  }, [fetchResults]);

  useEffect(() => {
    if (!user) return;
    api.get('/shortlists').then((r) => setShortlistedIds(new Set((r.data.data || []).map((x: any) => x.id)))).catch(() => {});
  }, [user]);

  const resetFilters = () => {
    setQ('');
    setType('all');
    setMinRent('');
    setMaxRent('');
    setBhk('');
    setFurnishing('all');
    setGender('all');
    setMeals(false);
    setVerifiedOnly(false);
    setMinTrust(0);
    setSort('trust_desc');
    setSearchParams({});
  };

  const handleToggleShortlist = async (propertyId: string) => {
    if (!user) {
      toast.info('Sign in to shortlist listings');
      navigate('/auth');
      return;
    }
    try {
      if (shortlistedIds.has(propertyId)) {
        await api.delete(`/shortlists/${propertyId}`);
        setShortlistedIds((prev) => { const n = new Set(prev); n.delete(propertyId); return n; });
        toast.info('Removed from shortlist');
      } else {
        await api.post('/shortlists', { property_id: propertyId });
        setShortlistedIds((prev) => new Set(prev).add(propertyId));
        toast.success('Added to shortlist');
      }
    } catch {
      toast.error('Unable to update shortlist');
    }
  };

  const FiltersPanel = (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h3 className="font-bold text-slate-900 text-sm">Filters</h3>
        <button onClick={resetFilters} className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:underline">
          <RotateCcw className="w-3 h-3" /> Reset
        </button>
      </div>

      {/* Category pills */}
      <div>
        <label className="block text-xs font-semibold text-slate-600 mb-2">Property Type</label>
        <div className="flex flex-wrap gap-1.5">
          {TYPE_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setType(opt.value)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                type === opt.value
                  ? 'bg-brand-600 text-white border-brand-600'
                  : 'bg-white text-slate-700 border-slate-200 hover:border-brand-400'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Budget */}
      <div>
        <label className="block text-xs font-semibold text-slate-600 mb-2">Monthly Budget (₹)</label>
        <div className="grid grid-cols-2 gap-2">
          <input
            type="number"
            min={0}
            value={minRent}
            onChange={(e) => setMinRent(e.target.value)}
            placeholder="Min"
            className="px-3 py-2 rounded-lg border border-slate-200 text-xs focus:ring-2 focus:ring-brand-500 focus:outline-none"
          />
          <input
            type="number"
            min={0}
            value={maxRent}
            onChange={(e) => setMaxRent(e.target.value)}
            placeholder="Max"
            className="px-3 py-2 rounded-lg border border-slate-200 text-xs focus:ring-2 focus:ring-brand-500 focus:outline-none"
          />
        </div>
      </div>

      {/* BHK */}
      <div>
        <label className="block text-xs font-semibold text-slate-600 mb-2">BHK (Homes / Flats / Lease)</label>
        <select
          value={bhk}
          onChange={(e) => setBhk(e.target.value)}
          className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white focus:ring-2 focus:ring-brand-500"
        >
          <option value="">Any BHK</option>
          <option value="1">1 BHK / Studio</option>
          <option value="2">2 BHK</option>
          <option value="3">3 BHK</option>
          <option value="4">4+ BHK</option>
        </select>
      </div>

      {/* Furnishing */}
      <div>
        <label className="block text-xs font-semibold text-slate-600 mb-2">Furnishing</label>
        <select
          value={furnishing}
          onChange={(e) => setFurnishing(e.target.value)}
          className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white focus:ring-2 focus:ring-brand-500"
        >
          <option value="all">Any</option>
          <option value="furnished">Furnished</option>
          <option value="semi_furnished">Semi-Furnished</option>
          <option value="unfurnished">Unfurnished</option>
        </select>
      </div>

      {/* PG / Hostel Filters */}
      <div className="p-3 rounded-xl bg-purple-50/70 border border-purple-100 space-y-3">
        <p className="text-[11px] font-bold uppercase tracking-wider text-purple-800">Hostel / PG Options</p>
        <select
          value={gender}
          onChange={(e) => setGender(e.target.value)}
          className="w-full px-2.5 py-1.5 rounded-lg border border-purple-200 text-xs bg-white"
        >
          <option value="all">Any Gender Preference</option>
          <option value="female">Women / Girls Only</option>
          <option value="male">Men / Boys Only</option>
          <option value="coed">Co-Ed / Mixed</option>
        </select>
        <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
          <input type="checkbox" checked={meals} onChange={(e) => setMeals(e.target.checked)} className="rounded text-brand-600" />
          Meals / Food included
        </label>
      </div>

      {/* Min Trust Score */}
      <div>
        <div className="flex justify-between text-xs font-semibold text-slate-600 mb-1.5">
          <span>Min Trust Score</span>
          <span className="text-brand-700">{minTrust}+</span>
        </div>
        <input
          type="range"
          min={0}
          max={95}
          step={5}
          value={minTrust}
          onChange={(e) => setMinTrust(Number(e.target.value))}
          className="w-full accent-brand-600"
        />
      </div>

      <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
        <input
          type="checkbox"
          checked={verifiedOnly}
          onChange={(e) => setVerifiedOnly(e.target.checked)}
          className="rounded text-emerald-600"
        />
        Verified Owners Only
      </label>
    </div>
  );

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8">
      {/* Top Search Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
        <div className="flex-1 flex items-center gap-2 bg-white border border-slate-200 rounded-xl px-3.5 py-2 shadow-sm">
          <Search className="w-4 h-4 text-slate-400" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search locality, title, hostel, PG, lease, or address…"
            className="w-full text-sm focus:outline-none"
          />
          {q && (
            <button onClick={() => setQ('')} className="text-slate-400 hover:text-slate-700">
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={() => setMobileFiltersOpen(true)}
            className="lg:hidden inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm font-semibold"
          >
            <SlidersHorizontal className="w-4 h-4" /> Filters
          </button>

          <select
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-brand-500"
          >
            <option value="trust_desc">Sort: Highest Trust</option>
            <option value="price_asc">Sort: Price Low → High</option>
            <option value="price_desc">Sort: Price High → Low</option>
            <option value="rating_desc">Sort: Highest Rated</option>
            <option value="newest">Sort: Newest</option>
          </select>

          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1">
            <button
              onClick={() => setView('list')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${view === 'list' ? 'bg-slate-900 text-white' : 'text-slate-600'}`}
            >
              <List className="w-3.5 h-3.5" /> List
            </button>
            <button
              onClick={() => setView('map')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${view === 'map' ? 'bg-slate-900 text-white' : 'text-slate-600'}`}
            >
              <MapIcon className="w-3.5 h-3.5" /> Map
            </button>
          </div>
        </div>
      </div>

      <div className="flex gap-8 items-start">
        {/* Desktop sidebar filters */}
        <aside className="hidden lg:block w-64 shrink-0 bg-white rounded-2xl border border-slate-200 p-5 shadow-card sticky top-24">
          {FiltersPanel}
        </aside>

        {/* Results */}
        <div className="flex-1 min-w-0">
          <div className="mb-4 flex items-center justify-between text-sm text-slate-600">
            <span>
              Showing <strong className="text-slate-900">{total}</strong> verified listing{total !== 1 ? 's' : ''}
            </span>
          </div>

          {error && (
            <div className="p-4 mb-6 rounded-xl bg-red-50 border border-red-200 text-sm text-red-700">
              {error}
            </div>
          )}

          {loading ? (
            <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-5">
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <div key={i} className="h-80 rounded-2xl bg-slate-200 animate-pulse" />
              ))}
            </div>
          ) : view === 'map' ? (
            <div className="space-y-4">
              <MapPanel properties={items} heightClass="h-[520px]" />
              <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-5">
                {items.map((p) => (
                  <PropertyCard key={p.id} property={p} isShortlisted={shortlistedIds.has(p.id)} onToggleShortlist={handleToggleShortlist} />
                ))}
              </div>
            </div>
          ) : items.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center">
              <p className="text-lg font-bold text-slate-900">No listings match these filters</p>
              <p className="text-sm text-slate-500 mt-1">Try widening your budget range, clearing the locality search, or resetting filters.</p>
              <button onClick={resetFilters} className="mt-4 px-5 py-2 rounded-xl bg-brand-600 text-white text-sm font-semibold hover:bg-brand-700">
                Reset All Filters
              </button>
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-5">
              {items.map((p) => (
                <PropertyCard key={p.id} property={p} isShortlisted={shortlistedIds.has(p.id)} onToggleShortlist={handleToggleShortlist} />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Mobile Filters Drawer */}
      {mobileFiltersOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex justify-end lg:hidden">
          <div className="w-80 max-w-full bg-white h-full p-5 overflow-y-auto shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-lg">Filter Listings</h3>
              <button onClick={() => setMobileFiltersOpen(false)} className="p-1.5 rounded-lg hover:bg-slate-100">
                <X className="w-5 h-5" />
              </button>
            </div>
            {FiltersPanel}
            <button
              onClick={() => setMobileFiltersOpen(false)}
              className="mt-6 w-full py-2.5 rounded-xl bg-brand-600 text-white text-sm font-bold"
            >
              Show {total} Results
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
