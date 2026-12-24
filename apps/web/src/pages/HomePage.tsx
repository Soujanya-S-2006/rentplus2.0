import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Search,
  ShieldCheck,
  Building2,
  Home,
  BedDouble,
  Users,
  FileSignature,
  QrCode,
  Scale,
  MapPin,
  ArrowRight,
  Sparkles,
  CheckCircle2,
} from 'lucide-react';
import { api } from '../api/client';
import { Property } from '../types';
import PropertyCard from '../components/PropertyCard';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

const CATEGORIES = [
  { label: 'Houses & Villas', desc: 'Independent homes', type: 'house,villa', icon: Home, color: 'bg-blue-50 text-brand-600' },
  { label: 'Apartments & Flats', desc: 'Verified 1–4 BHK', type: 'apartment,studio', icon: Building2, color: 'bg-indigo-50 text-indigo-600' },
  { label: 'Hostels', desc: 'Student & IT stays', type: 'hostel', icon: BedDouble, color: 'bg-purple-50 text-purple-600' },
  { label: 'PGs & Co-Living', desc: 'Meals & WiFi ready', type: 'pg', icon: Users, color: 'bg-emerald-50 text-emerald-600' },
  { label: 'Lease Properties', desc: 'Long-term & office', type: 'lease', icon: FileSignature, color: 'bg-amber-50 text-amber-600' },
];

export default function HomePage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const toast = useToast();
  const [query, setQuery] = useState('');
  const [selectedType, setSelectedType] = useState('all');
  const [featured, setFeatured] = useState<Property[]>([]);
  const [hostelPg, setHostelPg] = useState<Property[]>([]);
  const [leases, setLeases] = useState<Property[]>([]);
  const [shortlistedIds, setShortlistedIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const load = async () => {
      try {
        const [allRes, pgRes, leaseRes] = await Promise.all([
          api.get('/search/properties?limit=6&sort=trust_desc'),
          api.get('/search/properties?type=hostel,pg&limit=3&sort=trust_desc'),
          api.get('/search/properties?type=lease&limit=3&sort=trust_desc'),
        ]);
        setFeatured(allRes.data.data.items || []);
        setHostelPg(pgRes.data.data.items || []);
        setLeases(leaseRes.data.data.items || []);
        if (user) {
          const sl = await api.get('/shortlists');
          setShortlistedIds(new Set((sl.data.data || []).map((x: any) => x.id)));
        }
      } catch {
        // handled silently on landing
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [user]);

  const handleToggleShortlist = async (propertyId: string) => {
    if (!user) {
      toast.info('Please sign in to save properties to your shortlist.');
      navigate('/auth');
      return;
    }
    try {
      if (shortlistedIds.has(propertyId)) {
        await api.delete(`/shortlists/${propertyId}`);
        setShortlistedIds((prev) => {
          const n = new Set(prev);
          n.delete(propertyId);
          return n;
        });
        toast.info('Removed from shortlist');
      } else {
        await api.post('/shortlists', { property_id: propertyId });
        setShortlistedIds((prev) => new Set(prev).add(propertyId));
        toast.success('Saved to your shortlist!');
      }
    } catch {
      toast.error('Could not update shortlist');
    }
  };

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const params = new URLSearchParams();
    if (query.trim()) params.set('q', query.trim());
    if (selectedType !== 'all') params.set('type', selectedType);
    navigate(`/search?${params.toString()}`);
  };

  return (
    <div className="space-y-14 pb-16">
      {/* Hero */}
      <section className="relative bg-gradient-to-br from-slate-900 via-brand-900 to-brand-800 text-white overflow-hidden">
        <div className="absolute inset-0 opacity-10 bg-[radial-gradient(#fff_1px,transparent_1px)] [background-size:24px_24px]" />
        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 py-16 sm:py-22 lg:py-24">
          <div className="max-w-3xl">
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/10 border border-white/20 text-xs font-semibold text-blue-100 mb-5 backdrop-blur">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              Direct Owner-to-Tenant · Zero Brokers · AI Verified
            </div>
            <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight leading-[1.12]">
              Rent with <span className="text-blue-300">real trust</span> — Houses, Hostels, PGs & Lease.
            </h1>
            <p className="mt-4 text-base sm:text-lg text-slate-200 max-w-2xl leading-relaxed">
              Every RentPlus listing carries an explainable <strong>Trust Score</strong>, AI <strong>Fair-Rent benchmark</strong>, duplicate screening, live <strong>QR verification</strong>, Google Maps click-to-open directions, virtual house tours, and direct owner chat.
            </p>
          </div>

          {/* Search bar */}
          <form
            onSubmit={handleSearch}
            className="mt-8 bg-white rounded-2xl p-2 sm:p-2.5 shadow-elevated max-w-4xl flex flex-col sm:flex-row gap-2 text-slate-900"
          >
            <div className="flex-1 flex items-center gap-2.5 px-3">
              <Search className="w-5 h-5 text-slate-400 shrink-0" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search Indiranagar, Koramangala, HSR, Whitefield…"
                className="w-full py-2.5 text-sm font-medium focus:outline-none placeholder:text-slate-400"
              />
            </div>
            <select
              value={selectedType}
              onChange={(e) => setSelectedType(e.target.value)}
              className="px-3 py-2.5 rounded-xl bg-slate-100 text-sm font-semibold text-slate-700 border border-slate-200 focus:outline-none focus:ring-2 focus:ring-brand-500"
              aria-label="Property type"
            >
              <option value="all">All Types</option>
              <option value="house">Houses</option>
              <option value="apartment">Apartments</option>
              <option value="studio">Studios</option>
              <option value="pg">PGs / Co-Living</option>
              <option value="hostel">Hostels</option>
              <option value="lease">Lease Spaces</option>
            </select>
            <button
              type="submit"
              className="px-6 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-bold shadow-sm transition-colors flex items-center justify-center gap-2"
            >
              Search <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          {/* Sandbox notice */}
          <div className="mt-5 flex flex-wrap items-center gap-4 text-xs text-blue-200">
            <span className="inline-flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4 text-emerald-400" /> SQLite-powered live storage</span>
            <span className="inline-flex items-center gap-1.5"><MapPin className="w-4 h-4 text-blue-300" /> One-click Google Maps directions</span>
            <span className="inline-flex items-center gap-1.5"><Sparkles className="w-4 h-4 text-amber-300" /> Built-in AI Rental Copilot</span>
          </div>
        </div>
      </section>

      {/* Categories */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
          {CATEGORIES.map((cat) => (
            <Link
              key={cat.label}
              to={`/search?type=${cat.type}`}
              className="bg-white rounded-2xl border border-slate-200 p-4 shadow-card hover:shadow-elevated hover:border-brand-300 transition-all group"
            >
              <div className={`w-11 h-11 rounded-xl flex items-center justify-center ${cat.color} mb-3 group-hover:scale-105 transition-transform`}>
                <cat.icon className="w-5 h-5" />
              </div>
              <h3 className="font-bold text-slate-900 text-sm">{cat.label}</h3>
              <p className="text-xs text-slate-500 mt-0.5">{cat.desc}</p>
            </Link>
          ))}
        </div>
      </section>

      {/* Featured High-Trust Listings */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="flex items-end justify-between gap-4 mb-6">
          <div>
            <h2 className="text-2xl font-extrabold text-slate-900">Highest-Trust Verified Listings</h2>
            <p className="text-sm text-slate-500 mt-1">Owner identity verified, ownership proof approved & freshly confirmed.</p>
          </div>
          <Link to="/search" className="text-sm font-semibold text-brand-600 hover:text-brand-700 inline-flex items-center gap-1 shrink-0">
            View all <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
        {loading ? (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-80 rounded-2xl bg-slate-200 animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {featured.map((p) => (
              <PropertyCard
                key={p.id}
                property={p}
                isShortlisted={shortlistedIds.has(p.id)}
                onToggleShortlist={handleToggleShortlist}
              />
            ))}
          </div>
        )}
      </section>

      {/* Hostels & PGs Spotlight */}
      {hostelPg.length > 0 && (
        <section className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="bg-purple-50/70 border border-purple-100 rounded-3xl p-6 sm:p-8">
            <div className="flex items-end justify-between gap-4 mb-6">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-purple-700">Student & Co-Living</span>
                <h2 className="text-2xl font-extrabold text-slate-900 mt-1">Hostels & PGs with Meals</h2>
                <p className="text-sm text-slate-600 mt-1">Check real-time open beds, gender preferences, curfew policies, and sharing options.</p>
              </div>
              <Link to="/search?type=hostel,pg" className="text-sm font-semibold text-purple-700 hover:underline inline-flex items-center gap-1 shrink-0">
                Browse all <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
              {hostelPg.map((p) => (
                <PropertyCard
                  key={p.id}
                  property={p}
                  isShortlisted={shortlistedIds.has(p.id)}
                  onToggleShortlist={handleToggleShortlist}
                />
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Lease Availability Spotlight */}
      {leases.length > 0 && (
        <section className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="flex items-end justify-between gap-4 mb-6">
            <div>
              <span className="text-xs font-bold uppercase tracking-wider text-amber-700">Long-Term & Commercial</span>
              <h2 className="text-2xl font-extrabold text-slate-900 mt-1">Lease Availability</h2>
              <p className="text-sm text-slate-500 mt-1">Transparent lock-in period, lease duration, and refundable lump-sum terms.</p>
            </div>
            <Link to="/search?type=lease" className="text-sm font-semibold text-amber-700 hover:underline inline-flex items-center gap-1 shrink-0">
              All lease spaces <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {leases.map((p) => (
              <PropertyCard
                key={p.id}
                property={p}
                isShortlisted={shortlistedIds.has(p.id)}
                onToggleShortlist={handleToggleShortlist}
              />
            ))}
          </div>
        </section>
      )}

      {/* Why RentPlus Trust Pillars */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="bg-slate-900 text-white rounded-3xl p-8 sm:p-12">
          <div className="max-w-2xl mb-10">
            <h2 className="text-2xl sm:text-3xl font-extrabold">Built to eliminate fake listings & opaque pricing</h2>
            <p className="text-slate-300 mt-2 text-sm sm:text-base">
              Unlike generic listing boards, RentPlus enforces verification, screening, and freshness at the API level.
            </p>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {[
              { icon: ShieldCheck, title: 'Manual Owner & Listing Review', desc: 'DPDP consent, private KYC documents, and per-property administrator approval before a listing goes public.' },
              { icon: Scale, title: 'AI Fair-Rent Gauge', desc: 'Compares asking rent against locality, BHK, type & furnishing benchmarks with clear labels.' },
              { icon: QrCode, title: 'Live Property QR', desc: 'Every published home, PG or lease gets a tamper-proof QR link showing live availability & trust.' },
              { icon: MapPin, title: 'Google Maps & Tours', desc: 'One-click Google Maps directions, room-by-room virtual tours, and scheduled owner visits.' },
            ].map((item) => (
              <div key={item.title} className="bg-white/5 border border-white/10 rounded-2xl p-5">
                <item.icon className="w-6 h-6 text-blue-400 mb-3" />
                <h3 className="font-bold text-base">{item.title}</h3>
                <p className="text-xs text-slate-300 mt-1.5 leading-relaxed">{item.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
