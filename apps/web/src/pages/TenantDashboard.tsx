import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Heart, Calendar, MessageSquare, ExternalLink, MapPin, Mail, Search } from 'lucide-react';
import { api, getApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import PropertyCard from '../components/PropertyCard';

export default function TenantDashboard() {
  const { user } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState<'shortlist' | 'tours' | 'enquiries'>('shortlist');
  const [shortlists, setShortlists] = useState<any[]>([]);
  const [tours, setTours] = useState<any[]>([]);
  const [enquiries, setEnquiries] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const [sl, tr, eq] = await Promise.all([
        api.get('/shortlists'),
        api.get('/tours'),
        api.get('/enquiries'),
      ]);
      setShortlists(sl.data.data || []);
      setTours(tr.data.data || []);
      setEnquiries(eq.data.data || []);
    } catch (err) {
      toast.error(getApiError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (user) load();
  }, [user]);

  const removeShortlist = async (propertyId: string) => {
    try {
      await api.delete(`/shortlists/${propertyId}`);
      setShortlists((prev) => prev.filter((p) => p.id !== propertyId));
      toast.info('Removed from shortlist');
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const cancelTour = async (tourId: string) => {
    try {
      await api.patch(`/tours/${tourId}`, { status: 'cancelled' });
      setTours((prev) => prev.map((t) => (t.id === tourId ? { ...t, status: 'cancelled' } : t)));
      toast.info('Tour booking cancelled');
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900">Welcome, {user?.name}</h1>
          <p className="text-sm text-slate-500">Manage your shortlisted homes, hostels, PGs, leases, house tours, and enquiries.</p>
        </div>
        <div className="flex gap-2">
          <Link to="/messages" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 bg-white text-sm font-semibold hover:bg-slate-50">
            <MessageSquare className="w-4 h-4 text-brand-600" /> Open Chat Inbox
          </Link>
          <Link to="/search" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-600 text-white text-sm font-semibold hover:bg-brand-700">
            <Search className="w-4 h-4" /> Explore Listings
          </Link>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-2 border-b border-slate-200 pb-2">
        {[
          { id: 'shortlist', label: `Shortlisted (${shortlists.length})`, icon: Heart },
          { id: 'tours', label: `House Tours (${tours.length})`, icon: Calendar },
          { id: 'enquiries', label: `Enquiries (${enquiries.length})`, icon: Mail },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id as any)}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-semibold transition-colors ${
              tab === t.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <t.icon className="w-4 h-4" /> {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="h-48 rounded-2xl bg-slate-200 animate-pulse" />
      ) : tab === 'shortlist' ? (
        shortlists.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center">
            <p className="font-bold text-slate-900">Your shortlist is empty</p>
            <p className="text-sm text-slate-500 mt-1">Tap the heart icon on any listing to save it here.</p>
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {shortlists.map((p) => (
              <PropertyCard key={p.id} property={p} isShortlisted={true} onToggleShortlist={removeShortlist} />
            ))}
          </div>
        )
      ) : tab === 'tours' ? (
        <div className="space-y-3">
          {tours.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-500">
              No house tours booked yet. Open any property listing to schedule an in-person or video tour!
            </div>
          ) : (
            tours.map((t) => (
              <div key={t.id} className="bg-white rounded-2xl border border-slate-200 p-5 shadow-card flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Link to={`/properties/${t.property_id}`} className="font-bold text-slate-900 hover:text-brand-600">
                      {t.property_title}
                    </Link>
                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold uppercase ${
                      t.status === 'confirmed' ? 'bg-emerald-50 text-emerald-700'
                        : t.status === 'declined' || t.status === 'cancelled' ? 'bg-red-50 text-red-700'
                          : 'bg-amber-50 text-amber-700'
                    }`}>{t.status}</span>
                  </div>
                  <p className="text-xs text-slate-600">
                    <strong>{t.tour_type === 'video_call' ? 'Live Video Tour' : 'In-Person Visit'}</strong> · {t.scheduled_date} · {t.scheduled_slot} · Owner: {t.owner_name}
                  </p>
                  {t.owner_response && <p className="text-xs text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-lg inline-block">{t.owner_response}</p>}
                </div>
                <div className="flex items-center gap-2">
                  <a href={t.google_maps_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-brand-50 text-brand-700 text-xs font-semibold">
                    <MapPin className="w-3.5 h-3.5" /> Map <ExternalLink className="w-3 h-3" />
                  </a>
                  {t.status === 'pending' && (
                    <button onClick={() => cancelTour(t.id)} className="px-3 py-1.5 rounded-lg border border-red-200 text-red-600 text-xs font-semibold hover:bg-red-50">
                      Cancel
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {enquiries.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-500">No enquiries sent yet.</div>
          ) : (
            enquiries.map((e) => (
              <div key={e.id} className="bg-white rounded-2xl border border-slate-200 p-5 shadow-card">
                <div className="flex items-center justify-between gap-2">
                  <Link to={`/properties/${e.property_id}`} className="font-bold text-slate-900 hover:text-brand-600">{e.property_title}</Link>
                  <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[11px] font-bold uppercase">{e.status}</span>
                </div>
                <p className="text-sm text-slate-600 mt-1">{e.message}</p>
                <p className="text-xs text-slate-400 mt-1">Owner: {e.owner_name} · Preferred time: {e.preferred_contact_time}</p>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
