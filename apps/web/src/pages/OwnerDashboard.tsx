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
  Send,
  FileUp,
  Trash,
} from 'lucide-react';
import { api, getApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { formatINR, getTrustColor, getTypeBadgeLabel } from '../types';
import StatusBadge from '../components/StatusBadge';

export default function OwnerDashboard() {
  const { user, refreshUser } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState<'listings' | 'kyc' | 'tours' | 'enquiries'>('listings');
  const [listings, setListings] = useState<any[]>([]);
  const [tours, setTours] = useState<any[]>([]);
  const [enquiries, setEnquiries] = useState<any[]>([]);
  const [kyc, setKyc] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');

  // Manual owner KYC form (private validated uploads)
  const [legalName, setLegalName] = useState(user?.name || '');
  const [contactEmail, setContactEmail] = useState(user?.email || '');
  const [contactMobile, setContactMobile] = useState(user?.mobile || '');
  const [addressLine1, setAddressLine1] = useState('');
  const [addressLine2, setAddressLine2] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [pincode, setPincode] = useState('');
  const [idType, setIdType] = useState('passport');
  const [identityProof, setIdentityProof] = useState<File | null>(null);
  const [addressProof, setAddressProof] = useState<File | null>(null);
  const [ownershipProof, setOwnershipProof] = useState<File | null>(null);
  const [authorizationLetter, setAuthorizationLetter] = useState<File | null>(null);
  const [consent, setConsent] = useState(false);
  const [submittingKyc, setSubmittingKyc] = useState(false);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [lRes, tRes, eRes, vRes] = await Promise.all([
        api.get('/properties/mine'),
        api.get('/tours'),
        api.get('/enquiries'),
        api.get('/owners/kyc/status'),
      ]);
      setListings(lRes.data.data || []);
      setTours(tRes.data.data || []);
      setEnquiries(eRes.data.data || []);
      setKyc(vRes.data.data);
    } catch (err) {
      toast.error(getApiError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (user) loadAll();
  }, [user]);

  const kycStatus = kyc?.status || user?.kyc_status || 'NOT_SUBMITTED';
  const contactVerified = Boolean(user?.email_verified && user?.mobile_verified);

  const submitListingForReview = async (id: string) => {
    setBusyId(id);
    try {
      const res = await api.post(`/properties/${id}/submit`);
      toast.success(res.data.data.message || 'Submitted for administrator review.');
      loadAll();
    } catch (err) {
      toast.error(getApiError(err));
    } finally {
      setBusyId('');
    }
  };

  const confirmAvailability = async (id: string, response: 'still_available' | 'rented' | 'unpublish') => {
    setBusyId(id);
    try {
      await api.post(`/properties/${id}/availability`, { response });
      toast.success(`Listing marked as ${response.replace('_', ' ')}!`);
      loadAll();
    } catch (err) {
      toast.error(getApiError(err));
    } finally {
      setBusyId('');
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
    if (!identityProof || !addressProof || (!ownershipProof && !authorizationLetter)) {
      toast.error('Upload identity proof, address proof, and ownership proof or rental authorization letter.');
      return;
    }
    setSubmittingKyc(true);
    try {
      const fd = new FormData();
      fd.append('legal_name', legalName);
      fd.append('contact_email', contactEmail);
      fd.append('contact_mobile', contactMobile);
      fd.append('address_line1', addressLine1);
      fd.append('address_line2', addressLine2);
      fd.append('city', city);
      fd.append('state', state);
      fd.append('pincode', pincode);
      fd.append('identity_doc_type', idType);
      fd.append('consent_accepted', 'true');
      fd.append('verification_method', 'manual_review');
      fd.append('identity_proof', identityProof);
      fd.append('address_proof', addressProof);
      if (ownershipProof) fd.append('ownership_proof', ownershipProof);
      if (authorizationLetter) fd.append('authorization_letter', authorizationLetter);
      const res = await api.post('/owners/kyc/submit', fd);
      toast.success(res.data.data.notice || 'KYC submitted for manual admin review.');
      await refreshUser();
      loadAll();
    } catch (err) {
      toast.error(getApiError(err));
    } finally {
      setSubmittingKyc(false);
    }
  };

  const deleteKycDoc = async (docId: string) => {
    try {
      await api.delete(`/owners/kyc/documents/${docId}`);
      toast.success('Private KYC document deleted.');
      loadAll();
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const withdrawConsent = async () => {
    if (!confirm('Withdraw KYC consent? All private KYC documents will be permanently deleted and your KYC status reset.')) return;
    try {
      await api.post('/owners/kyc/withdraw-consent');
      toast.success('Consent withdrawn and private KYC documents deleted.');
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

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-extrabold text-slate-900">Owner Dashboard</h1>
            <StatusBadge status={kycStatus} />
          </div>
          <p className="text-sm text-slate-500 mt-1">
            Manage houses, hostels, PGs & lease listings, confirm availability, download QR posters, and respond to tenants.
          </p>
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

      {(!contactVerified || kycStatus !== 'VERIFIED') && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 flex items-start gap-3 text-xs text-amber-900">
          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-bold">Complete verification before your listings can go live</p>
            <p>
              {!contactVerified
                ? 'Verify both your email address and mobile number first (check your inbox / OTP on the sign-in page). '
                : ''}
              {kycStatus !== 'VERIFIED'
                ? `Owner KYC is currently ${kycStatus}. Upload private documents in the Owner KYC tab for manual administrator review. Only after KYC is VERIFIED and an administrator approves each listing will it be visible to tenants.`
                : ''}
            </p>
          </div>
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {[
          { id: 'listings', label: `My Listings (${listings.length})`, icon: QrCode },
          { id: 'kyc', label: 'Owner KYC (Manual Review)', icon: ShieldCheck },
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
                      <StatusBadge status={p.status} />
                      <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${ts.bg} ${ts.text}`}>
                        Trust {p.trust_score ?? 0}/100
                      </span>
                    </div>

                    <Link to={`/properties/${p.id}`} className="text-lg font-extrabold text-slate-900 hover:text-brand-600 block truncate">
                      {p.title}
                    </Link>
                    <p className="text-xs text-slate-500">
                      {p.locality}, {p.city} · <strong>{formatINR(p.rent)}/mo</strong> · {p.image_count} photos · {p.document_count} private docs
                    </p>

                    {p.verification_rejection_reason && (
                      <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700 bg-red-50 px-2.5 py-1 rounded-lg">
                        <AlertTriangle className="w-3.5 h-3.5" /> Admin reason: {p.verification_rejection_reason}
                      </div>
                    )}
                    {p.duplicate_status === 'possible_duplicate' && (
                      <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700 bg-red-50 px-2.5 py-1 rounded-lg">
                        <AlertTriangle className="w-3.5 h-3.5" /> Flagged by duplicate check — awaiting admin review
                      </div>
                    )}

                    <div className="flex flex-wrap gap-2 pt-2">
                      {['DRAFT', 'PENDING_VERIFICATION', 'UNDER_REVIEW', 'REJECTED'].includes(p.status) && (
                        <button
                          disabled={busyId === p.id || kycStatus !== 'VERIFIED'}
                          onClick={() => submitListingForReview(p.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold disabled:opacity-50"
                          title={kycStatus !== 'VERIFIED' ? 'Your owner KYC must be VERIFIED first' : ''}
                        >
                          <Send className="w-3.5 h-3.5" /> Submit for Admin Review
                        </button>
                      )}
                      {p.status === 'APPROVED' && (
                        <>
                          <button
                            disabled={busyId === p.id}
                            onClick={() => confirmAvailability(p.id, 'still_available')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-semibold"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" /> Confirm Available
                          </button>
                          <a
                            href={`/api/v1/properties/${p.id}/qr?format=png`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-brand-50 hover:bg-brand-100 text-brand-700 text-xs font-semibold"
                          >
                            <Download className="w-3.5 h-3.5" /> QR PNG
                          </a>
                        </>
                      )}
                      <button
                        disabled={busyId === p.id}
                        onClick={() => confirmAvailability(p.id, 'rented')}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
                      >
                        Mark Rented
                      </button>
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
        <div className="grid lg:grid-cols-2 gap-6">
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-card space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">KYC Status</h3>
              <StatusBadge status={kycStatus} />
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              {kyc?.verification_notice || 'Owner KYC is reviewed manually by a RentPlus administrator. Uploaded documents are private and are not government-verified.'}
            </p>
            {kyc?.profile?.rejection_reason && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
                <strong>Admin review note:</strong> {kyc.profile.rejection_reason}
              </div>
            )}
            <div className="text-xs text-slate-600 space-y-1 border-t border-slate-100 pt-3">
              <p>Reference: <strong>{kyc?.profile?.kyc_provider_ref || '—'}</strong></p>
              <p>Method: <strong>{kyc?.profile?.kyc_verification_method || 'manual_review'}</strong></p>
              <p>Submitted: <strong>{kyc?.profile?.kyc_submitted_at || '—'}</strong></p>
              <p>Reviewed: <strong>{kyc?.profile?.kyc_reviewed_at || '—'}</strong></p>
              <p>Retention policy: <strong>{kyc?.data_retention_days ?? 365} days</strong></p>
            </div>

            <h4 className="font-bold text-slate-900 pt-2">Review History</h4>
            {(kyc?.history || []).length === 0 ? (
              <p className="text-sm text-slate-500">No KYC submissions yet.</p>
            ) : (
              <div className="space-y-2 max-h-56 overflow-y-auto">
                {kyc.history.map((h: any) => (
                  <div key={h.id} className="p-3 rounded-xl bg-slate-50 border border-slate-100 text-xs space-y-1">
                    <div className="flex justify-between items-center gap-2">
                      <span className="font-semibold">{h.provider_reference || h.id.slice(0, 8)}</span>
                      <StatusBadge status={h.status} />
                    </div>
                    <p className="text-slate-600">{h.legal_name} · {h.identity_doc_type} · {h.submitted_at}</p>
                    {h.rejection_reason && <p className="text-red-700">Reason: {h.rejection_reason}</p>}
                  </div>
                ))}
              </div>
            )}

            <h4 className="font-bold text-slate-900 pt-2">Private Documents</h4>
            {(kyc?.documents || []).length === 0 ? (
              <p className="text-sm text-slate-500">No documents stored.</p>
            ) : (
              <div className="space-y-2">
                {kyc.documents.map((d: any) => (
                  <div key={d.id} className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-100 text-xs">
                    <span className="truncate"><strong>{d.doc_category.replace('_', ' ')}</strong>: {d.original_name}</span>
                    {['NOT_SUBMITTED', 'REJECTED', 'RESUBMISSION_REQUIRED'].includes(kycStatus) && (
                      <button onClick={() => deleteKycDoc(d.id)} className="text-red-600 hover:underline inline-flex items-center gap-1 shrink-0">
                        <Trash className="w-3 h-3" /> Delete
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
            {(kyc?.documents || []).length > 0 && (
              <button onClick={withdrawConsent} className="text-xs font-semibold text-red-600 hover:underline pt-2">
                Withdraw KYC consent & erase private documents
              </button>
            )}
          </div>

          {kyc?.can_resubmit ? (
            <form onSubmit={handleSubmitKyc} className="bg-white rounded-2xl border border-slate-200 p-6 shadow-card space-y-4">
              <div className="flex items-center gap-2">
                <FileUp className="w-5 h-5 text-brand-600" />
                <h3 className="font-bold text-slate-900">Submit Owner KYC for Manual Review</h3>
              </div>
              <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-900">
                Upload PDF, JPEG or PNG files (max 8 MB each). Do not use real Aadhaar/PAN numbers in this demo environment.
                Documents are stored privately and are viewable only by you and an administrator.
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <Field label="Legal Full Name" value={legalName} onChange={setLegalName} required />
                <Field label="Identity Document Type" select value={idType} onChange={setIdType} options={[
                  ['passport', 'Passport'],
                  ['driving_license', 'Driving License'],
                  ['voter_id', 'Voter ID'],
                  ['other_government_id', 'Other Government ID'],
                ]} />
                <Field label="Contact Email" type="email" value={contactEmail} onChange={setContactEmail} required />
                <Field label="Contact Mobile" value={contactMobile} onChange={setContactMobile} required />
                <Field label="Address Line 1" value={addressLine1} onChange={setAddressLine1} required />
                <Field label="Address Line 2" value={addressLine2} onChange={setAddressLine2} />
                <Field label="City" value={city} onChange={setCity} required />
                <Field label="State" value={state} onChange={setState} required />
                <Field label="Pincode (6 digits)" value={pincode} onChange={setPincode} required maxLength={6} />
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <FileField label="Identity Proof *" file={identityProof} onChange={setIdentityProof} />
                <FileField label="Address Proof *" file={addressProof} onChange={setAddressProof} />
                <FileField label="Ownership Proof" file={ownershipProof} onChange={setOwnershipProof} />
                <FileField label="Rental Authorization Letter" file={authorizationLetter} onChange={setAuthorizationLetter} />
              </div>
              <label className="flex items-start gap-2 text-xs text-slate-600">
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5" />
                <span>I give explicit consent under DPDP Act 2023 for RentPlus to process these private KYC documents for manual administrator review.</span>
              </label>
              <button type="submit" disabled={!contactVerified || submittingKyc || !consent}
                className="w-full py-2.5 rounded-xl bg-brand-600 text-white text-sm font-bold hover:bg-brand-700 disabled:opacity-50">
                {submittingKyc ? 'Uploading…' : 'Submit for Manual Review'}
              </button>
              {!contactVerified && <p className="text-xs text-red-700">Verify your email and mobile number before submitting KYC.</p>}
            </form>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-card flex flex-col items-center justify-center text-center space-y-3">
              <ShieldCheck className="w-12 h-12 text-emerald-600" />
              <h3 className="font-bold text-slate-900">KYC Submitted / Verified</h3>
              <p className="text-xs text-slate-600 max-w-sm">
                {kycStatus === 'VERIFIED'
                  ? 'Your owner identity was manually reviewed by an administrator. You can now submit property listings for per-property admin approval.'
                  : 'Your KYC submission is in the administrator review queue. You will be notified once a decision is recorded.'}
              </p>
            </div>
          )}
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

function Field(props: {
  label: string; value: string; onChange: (v: string) => void;
  type?: string; required?: boolean; maxLength?: number;
  select?: boolean; options?: Array<[string, string]>;
}) {
  return (
    <div>
      <label className="block text-xs font-semibold text-slate-700 mb-1">{props.label}</label>
      {props.select ? (
        <select value={props.value} onChange={(e) => props.onChange(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white">
          {(props.options || []).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      ) : (
        <input
          required={props.required} type={props.type || 'text'} maxLength={props.maxLength}
          value={props.value} onChange={(e) => props.onChange(e.target.value)}
          className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
        />
      )}
    </div>
  );
}

function FileField({ label, file, onChange }: { label: string; file: File | null; onChange: (f: File | null) => void }) {
  return (
    <label className="block p-3 rounded-xl border border-dashed border-slate-300 bg-slate-50 cursor-pointer hover:border-brand-500">
      <span className="block text-xs font-semibold text-slate-700 mb-1">{label}</span>
      <span className="block text-[11px] text-slate-500 truncate">{file ? file.name : 'PDF / JPG / PNG · max 8 MB'}</span>
      <input type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
        onChange={(e) => onChange(e.target.files?.[0] || null)} className="hidden" />
    </label>
  );
}
