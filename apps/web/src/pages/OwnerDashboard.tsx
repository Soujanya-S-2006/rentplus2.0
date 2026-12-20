import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  PlusCircle,
  ShieldCheck,
  AlertTriangle,
  QrCode,
  Download,
  CheckCircle2,
  Trash2,
  Edit3,
  MessageSquare,
  Calendar,
  Mail,
} from 'lucide-react';
import { api, getApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { formatINR, getTrustColor, getTypeBadgeLabel } from '../types';

export default function OwnerDashboard() {
  const { user, refreshUser } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState<'listings' | 'kyc' | 'tours' | 'enquiries'>('listings');
  const [listings, setListings] = useState<any[]>([]);
  const [tours, setTours] = useState<any[]>([]);
  const [enquiries, setEnquiries] = useState<any[]>([]);
  const [verStatus, setVerStatus] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  // eKYC form
  const [fullName, setFullName] = useState(user?.name || '');
  const [idType, setIdType] = useState<'aadhaar_masked' | 'pan_masked' | 'driving_license_masked'>('aadhaar_masked');
  const [idLast4, setIdLast4] = useState('');
  const [consent, setConsent] = useState(false);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [lRes, tRes, eRes, vRes] = await Promise.all([
        api.get('/properties/mine'),
        api.get('/tours'),
        api.get('/enquiries'),
        api.get('/owners/me/verification-status'),
      ]);
      setListings(lRes.data.data || []);
      setTours(tRes.data.data || []);
      setEnquiries(eRes.data.data || []);
      setVerStatus(vRes.data.data);
    } catch (err) {
      toast.error(getApiError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (user) loadAll();
  }, [user]);

  const confirmAvailability = async (id: string, response: 'still_available' | 'rented' | 'unpublish') => {
    try {
      await api.post(`/properties/${id}/availability`, { response });
      toast.success(`Listing marked as ${response.replace('_', ' ')}!`);
      loadAll();
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const deleteListing = async (id: string) => {
    if (!confirm('Are you sure you want to remove this listing?')) return;
    try {
      await api.delete(`/properties/${id}`);
      toast.info('Listing removed');
      loadAll();
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const handleSubmitKyc = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.post('/owners/me/identity-verification', {
        full_name: fullName,
        id_type: idType,
        id_last4: idLast4,
        consent_accepted: consent,
      });
      toast.success(res.data.data.notes || 'Sandbox eKYC submitted!');
      setIdLast4('');
      await refreshUser();
      loadAll();
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const respondTour = async (tourId: string, status: 'confirmed' | 'declined' | 'completed') => {
    const owner_response = status === 'confirmed' ? 'Confirmed! Looking forward to hosting you.' : undefined;
    try {
      await api.patch(`/tours/${tourId}`, { status, owner_response });
      toast.success(`Tour ${status}!`);
      loadAll();
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const updateEnquiryStatus = async (enqId: string, status: 'read' | 'responded') => {
    try {
      await api.patch(`/enquiries/${enqId}`, { status });
      setEnquiries((prev) => prev.map((e) => (e.id === enqId ? { ...e, status } : e)));
      toast.success(`Marked enquiry as ${status}`);
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const ekyc = verStatus?.profile?.ekyc_status || user?.profile?.ekyc_status || 'pending';

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-extrabold text-slate-900">Owner Dashboard</h1>
            <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold capitalize inline-flex items-center gap-1 ${
              ekyc === 'approved' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-amber-50 text-amber-700 border border-amber-200'
            }`}>
              <ShieldCheck className="w-3.5 h-3.5" /> eKYC: {ekyc.replace('_', ' ')} (Sandbox)
            </span>
          </div>
          <p className="text-sm text-slate-500 mt-0.5">Manage houses, hostels, PGs & lease listings, confirm availability, download QR posters, and respond to tenants.</p>
        </div>

        <div className="flex gap-2">
          <Link to="/messages" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 bg-white text-sm font-semibold hover:bg-slate-50">
            <MessageSquare className="w-4 h-4 text-brand-600" /> Messages
          </Link>
          <Link to="/owner/listings/new" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold shadow-sm">
            <PlusCircle className="w-4 h-4" /> Add Listing
          </Link>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {[
          { id: 'listings', label: `My Listings (${listings.length})`, icon: QrCode },
          { id: 'kyc', label: 'Identity Verification (eKYC)', icon: ShieldCheck },
          { id: 'tours', label: `Tour Requests (${tours.length})`, icon: Calendar },
          { id: 'enquiries', label: `Enquiries (${enquiries.length})`, icon: Mail },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id as any)}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-semibold ${
              tab === t.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <t.icon className="w-4 h-4" /> {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="h-48 rounded-2xl bg-slate-200 animate-pulse" />
      ) : tab === 'listings' ? (
        <div className="space-y-4">
          {listings.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center">
              <p className="font-bold text-slate-900">No properties listed yet</p>
              <Link to="/owner/listings/new" className="inline-block mt-4 px-5 py-2.5 rounded-xl bg-brand-600 text-white text-sm font-semibold">
                Create First Listing
              </Link>
            </div>
          ) : (
            listings.map((p) => {
              const ts = getTrustColor(p.trust_score || 0);
              return (
                <div key={p.id} className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-card flex flex-col lg:flex-row gap-4">
                  <img
                    src={p.cover_url || '/uploads/seed/living-room.jpg'}
                    alt={p.title}
                    className="w-full lg:w-44 h-36 rounded-xl object-cover shrink-0"
                  />
                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-slate-900 text-white text-[10px] font-bold uppercase">
                        {getTypeBadgeLabel(p.property_type)}
                      </span>
                      <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold capitalize ${
                        p.status === 'published' ? 'bg-emerald-50 text-emerald-700'
                          : p.status === 'pending_duplicate_review' ? 'bg-red-50 text-red-700'
                            : 'bg-amber-50 text-amber-700'
                      }`}>
                        {p.status.replace(/_/g, ' ')}
                      </span>
                      <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${ts.bg} ${ts.text}`}>
                        Trust {p.trust_score ?? 0}/100
                      </span>
                    </div>

                    <Link to={`/properties/${p.id}`} className="text-lg font-extrabold text-slate-900 hover:text-brand-600 block truncate">
                      {p.title}
                    </Link>
                    <p className="text-xs text-slate-500">{p.locality}, {p.city} · <strong>{formatINR(p.rent)}/mo</strong> · {p.image_count} photos</p>

                    {p.duplicate_status === 'possible_duplicate' && (
                      <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700 bg-red-50 px-2.5 py-1 rounded-lg">
                        <AlertTriangle className="w-3.5 h-3.5" /> Flagged by AI duplicate check — awaiting admin review
                      </div>
                    )}

                    {/* Action buttons */}
                    <div className="flex flex-wrap gap-2 pt-2">
                      <button
                        onClick={() => confirmAvailability(p.id, 'still_available')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-semibold"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> Confirm Available
                      </button>
                      <button
                        onClick={() => confirmAvailability(p.id, 'rented')}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
                      >
                        Mark Rented
                      </button>
                      <a
                        href={`/api/v1/properties/${p.id}/qr?format=png`}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-brand-50 hover:bg-brand-100 text-brand-700 text-xs font-semibold"
                      >
                        <Download className="w-3.5 h-3.5" /> QR PNG
                      </a>
                      <Link
                        to={`/owner/listings/${p.id}/edit`}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-700 text-xs font-semibold hover:bg-slate-50"
                      >
                        <Edit3 className="w-3.5 h-3.5" /> Edit
                      </Link>
                      <button
                        onClick={() => deleteListing(p.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 text-red-600 text-xs font-semibold hover:bg-red-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Delete
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : tab === 'kyc' ? (
        <div className="grid md:grid-cols-2 gap-6">
          <form onSubmit={handleSubmitKyc} className="bg-white rounded-2xl border border-slate-200 p-6 shadow-card space-y-4">
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
              <strong>Sandbox Mode (Mock eKYC Adapter):</strong> Do NOT enter real Aadhaar/PAN numbers. Provide only 4 sample characters for verification testing (ending in <code>0000</code> simulates rejection).
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Legal Full Name</label>
              <input required value={fullName} onChange={(e) => setFullName(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Document Type</label>
              <select value={idType} onChange={(e) => setIdType(e.target.value as any)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white">
                <option value="aadhaar_masked">Masked Aadhaar (last 4 only)</option>
                <option value="pan_masked">Masked PAN (last 4 only)</option>
                <option value="driving_license_masked">Masked Driving License (last 4 only)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Last 4 Characters Only</label>
              <input required maxLength={4} minLength={4} value={idLast4} onChange={(e) => setIdLast4(e.target.value)} placeholder="e.g. 4821" className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
            </div>
            <label className="flex items-start gap-2 text-xs text-slate-600 cursor-pointer">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 rounded text-brand-600" />
              <span>I give explicit consent under the <strong>DPDP Act 2023</strong> to verify my identity status. RentPlus stores only verification status, masked reference ID & timestamp.</span>
            </label>
            <button type="submit" className="w-full py-2.5 rounded-xl bg-brand-600 text-white text-sm font-bold hover:bg-brand-700">
              Submit Sandbox eKYC
            </button>
          </form>

          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-card space-y-3">
            <h3 className="font-bold text-slate-900">Verification History</h3>
            {(verStatus?.history || []).length === 0 ? (
              <p className="text-sm text-slate-500">No verification submissions yet.</p>
            ) : (
              verStatus.history.map((h: any) => (
                <div key={h.id} className="p-3 rounded-xl bg-slate-50 border border-slate-100 text-xs space-y-1">
                  <div className="flex justify-between font-bold">
                    <span>{h.reference_id}</span>
                    <span className="capitalize text-brand-700">{h.status.replace('_', ' ')}</span>
                  </div>
                  <p className="text-slate-600">{h.notes}</p>
                </div>
              ))
            )}
          </div>
        </div>
      ) : tab === 'tours' ? (
        <div className="space-y-3">
          {tours.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-500">No house tour requests yet.</div>
          ) : (
            tours.map((t) => (
              <div key={t.id} className="bg-white rounded-2xl border border-slate-200 p-5 shadow-card flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="font-bold text-slate-900">{t.property_title}</p>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Tenant: <strong>{t.tenant_name}</strong> · {t.tour_type === 'video_call' ? 'Video Tour' : 'In-Person'} · {t.scheduled_date} ({t.scheduled_slot})
                  </p>
                  {t.notes && <p className="text-xs text-slate-500 mt-1">“{t.notes}”</p>}
                </div>
                <div className="flex items-center gap-2">
                  <span className="px-2 py-1 rounded-full bg-slate-100 text-[11px] font-bold uppercase">{t.status}</span>
                  {t.status === 'pending' && (
                    <>
                      <button onClick={() => respondTour(t.id, 'confirmed')} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold">Confirm</button>
                      <button onClick={() => respondTour(t.id, 'declined')} className="px-3 py-1.5 rounded-lg border border-red-200 text-red-600 text-xs font-bold">Decline</button>
                    </>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {enquiries.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-500">No enquiries received yet.</div>
          ) : (
            enquiries.map((e) => (
              <div key={e.id} className="bg-white rounded-2xl border border-slate-200 p-5 shadow-card flex flex-wrap justify-between gap-4">
                <div>
                  <p className="font-bold text-slate-900">{e.property_title}</p>
                  <p className="text-xs text-slate-600">From: <strong>{e.tenant_name}</strong> ({e.tenant_mobile || e.tenant_email}) · {e.preferred_contact_time}</p>
                  <p className="text-sm text-slate-700 mt-1">{e.message}</p>
                </div>
                <div className="flex items-center gap-2 h-fit">
                  <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 text-[11px] font-bold uppercase">{e.status}</span>
                  {e.status !== 'responded' && (
                    <button onClick={() => updateEnquiryStatus(e.id, 'responded')} className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold">
                      Mark Responded
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
