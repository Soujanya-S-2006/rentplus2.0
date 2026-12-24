import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  ShieldCheck,
  CopyCheck,
  Flag,
  Cpu,
  Users,
  ScrollText,
  RefreshCw,
  FileText,
  CheckCircle2,
  XCircle,
  KeyRound,
  LogOut,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { api, getApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { formatINR } from '../types';
import StatusBadge from '../components/StatusBadge';

type Tab = 'overview' | 'kyc' | 'properties' | 'duplicates' | 'reports' | 'trust' | 'models' | 'users' | 'security' | 'audit';

export default function AdminDashboard() {
  const { refreshUser } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('overview');
  const [stats, setStats] = useState<any>(null);
  const [kycQueue, setKycQueue] = useState<any[]>([]);
  const [propertyQueue, setPropertyQueue] = useState<any[]>([]);
  const [duplicates, setDuplicates] = useState<any[]>([]);
  const [reports, setReports] = useState<any[]>([]);
  const [trustRows, setTrustRows] = useState<any[]>([]);
  const [modelsData, setModelsData] = useState<any>(null);
  const [users, setUsers] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [adminAuditLogs, setAdminAuditLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [reasonById, setReasonById] = useState<Record<string, string>>({});
  const [mfaSecret, setMfaSecret] = useState('');
  const [mfaTotp, setMfaTotp] = useState('');
  const [mfaDisable, setMfaDisable] = useState({ password: '', totp: '' });
  const [newAdmin, setNewAdmin] = useState({ name: '', email: '', password: '' });
  const [sessionsFor, setSessionsFor] = useState<string | null>(null);
  const [sessions, setSessions] = useState<any[]>([]);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [st, kq, pq, dp, rp, tr, md, us, al, aal] = await Promise.all([
        api.get('/admin/dashboard/stats'),
        api.get('/admin/kyc'),
        api.get('/admin/property-verifications'),
        api.get('/admin/duplicates'),
        api.get('/admin/reports'),
        api.get('/admin/trust-scores'),
        api.get('/admin/models'),
        api.get('/admin/users'),
        api.get('/admin/audit-logs'),
        api.get('/admin/admin-audit-logs'),
      ]);
      setStats(st.data.data);
      setKycQueue(kq.data.data || []);
      setPropertyQueue(pq.data.data || []);
      setDuplicates(dp.data.data || []);
      setReports(rp.data.data || []);
      setTrustRows(tr.data.data || []);
      setModelsData(md.data.data);
      setUsers(us.data.data || []);
      setAuditLogs(al.data.data || []);
      setAdminAuditLogs(aal.data.data || []);
    } catch (err) {
      toast.error(getApiError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadAll(); }, []);

  const decideKyc = async (id: string, decision: 'UNDER_REVIEW' | 'VERIFIED' | 'REJECTED' | 'RESUBMISSION_REQUIRED') => {
    try {
      await api.post(`/admin/kyc/${id}/decision`, { decision, reason: reasonById[id] || undefined });
      toast.success(`Owner KYC marked ${decision.replace('_', ' ').toLowerCase()}.`);
      setReasonById((p) => ({ ...p, [id]: '' }));
      loadAll();
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const decideProperty = async (id: string, decision: 'UNDER_REVIEW' | 'APPROVED' | 'REJECTED' | 'SUSPENDED') => {
    try {
      await api.post(`/admin/property-verifications/${id}/decision`, { decision, reason: reasonById[id] || undefined });
      toast.success(`Listing marked ${decision.replace('_', ' ').toLowerCase()}.`);
      setReasonById((p) => ({ ...p, [id]: '' }));
      loadAll();
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const openKycDoc = (downloadUrl: string) => window.open(downloadUrl, '_blank', 'noopener,noreferrer');

  const viewPropertyDoc = async (signUrl: string) => {
    try {
      const res = await api.get(signUrl);
      window.open(res.data.data.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const decideDuplicate = async (id: string, decision: 'mark_duplicate' | 'not_duplicate') => {
    try {
      await api.post(`/admin/duplicates/${id}/decision`, { decision });
      toast.success(`Duplicate marked as ${decision.replace('_', ' ')}.`);
      loadAll();
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const decideReport = async (id: string, decision: 'upheld' | 'dismissed', unpublish = false) => {
    try {
      await api.post(`/admin/reports/${id}/decision`, { decision, unpublish });
      toast.success(`Report ${decision}!`);
      loadAll();
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const toggleUserStatus = async (userId: string, nextStatus: 'active' | 'suspended') => {
    try {
      await api.patch(`/admin/users/${userId}`, { status: nextStatus });
      toast.success(`User status set to ${nextStatus}`);
      loadAll();
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const showSessions = async (userId: string) => {
    try {
      const res = await api.get(`/admin/users/${userId}/sessions`);
      setSessionsFor(userId);
      setSessions(res.data.data || []);
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const revokeSessions = async (userId: string) => {
    try {
      const res = await api.post(`/admin/users/${userId}/revoke-sessions`);
      toast.info(`Revoked ${res.data.data.revoked_sessions} session(s).`);
      showSessions(userId);
      loadAll();
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const setupMfa = async () => {
    try {
      const res = await api.post('/auth/admin/mfa/setup');
      setMfaSecret(res.data.data.secret);
      toast.info('Add the secret to your authenticator app, then confirm with a 6-digit code.');
    } catch (err) { toast.error(getApiError(err)); }
  };

  const enableMfa = async () => {
    try {
      await api.post('/auth/admin/mfa/enable', { totp: mfaTotp });
      toast.success('MFA enabled for your admin account.');
      setMfaSecret(''); setMfaTotp('');
      await refreshUser(); loadAll();
    } catch (err) { toast.error(getApiError(err)); }
  };

  const disableMfa = async () => {
    try {
      await api.post('/auth/admin/mfa/disable', mfaDisable);
      toast.success('MFA disabled.');
      setMfaDisable({ password: '', totp: '' });
      await refreshUser(); loadAll();
    } catch (err) { toast.error(getApiError(err)); }
  };

  const provisionAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/admin/admins', newAdmin);
      toast.success('Administrator provisioned.');
      setNewAdmin({ name: '', email: '', password: '' });
      loadAll();
    } catch (err) { toast.error(getApiError(err)); }
  };

  const runAvailabilitySweep = async () => {
    try {
      const res = await api.post('/admin/jobs/availability-sweep');
      toast.info(`Availability sweep completed. Flagged ${res.data.data.flagged_count} stale listing(s).`);
      loadAll();
    } catch (err) { toast.error(getApiError(err)); }
  };

  const tabs: Array<{ id: Tab; label: string; icon: any; badge?: number }> = [
    { id: 'overview', label: 'Analytics', icon: BarChart3 },
    { id: 'kyc', label: 'Owner KYC', icon: ShieldCheck, badge: stats?.queues?.pending_kyc || 0 },
    { id: 'properties', label: 'Property Approvals', icon: CheckCircle2, badge: stats?.queues?.pending_property_verification || 0 },
    { id: 'duplicates', label: 'Duplicates', icon: CopyCheck, badge: stats?.queues?.pending_duplicates || 0 },
    { id: 'reports', label: 'Reports', icon: Flag, badge: stats?.queues?.open_reports || 0 },
    { id: 'trust', label: 'Trust Scores', icon: CheckCircle2 },
    { id: 'models', label: 'AI Models', icon: Cpu },
    { id: 'users', label: 'Users & Sessions', icon: Users },
    { id: 'security', label: 'Admin Security', icon: KeyRound },
    { id: 'audit', label: 'Audit Logs', icon: ScrollText },
  ];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-extrabold text-slate-900">Admin Moderation & AI Console</h1>
            <span className="px-2.5 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-slate-700 text-[11px] font-bold">
              Manual Review
            </span>
          </div>
          <p className="text-sm text-slate-500 mt-0.5">
            Review owner KYC & per-property submissions, resolve AI duplicate flags, review tenant reports, and monitor fair-rent metrics.
          </p>
        </div>
        <button onClick={runAvailabilitySweep} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-brand-600 transition-colors">
          <RefreshCw className="w-3.5 h-3.5" /> Run Availability Freshness Sweep
        </button>
      </div>

      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2">
        {tabs.map((t) => (
          <button key={t.id} onClick={() => setTab(t.id)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-colors ${
              tab === t.id ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}>
            <t.icon className="w-3.5 h-3.5" /> {t.label}
            {t.badge ? (
              <span className={`px-1.5 py-0.5 rounded-full text-[10px] ${tab === t.id ? 'bg-white text-brand-700' : 'bg-red-100 text-red-700'}`}>
                {t.badge}
              </span>
            ) : null}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="h-64 rounded-2xl bg-slate-200 animate-pulse" />
      ) : tab === 'overview' && stats ? (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { label: 'Total Users', value: stats.users.total, sub: `${stats.users.owners} owners · ${stats.users.tenants} tenants · ${stats.users.verified_owners} verified owners` },
              { label: 'Avg Trust Score', value: `${stats.avg_trust_score}/100`, sub: 'Across all listings' },
              { label: 'Pending Reviews', value: stats.queues.pending_kyc + stats.queues.pending_property_verification, sub: `${stats.queues.pending_kyc} owner KYC · ${stats.queues.pending_property_verification} properties` },
              { label: 'Flagged Queues', value: stats.queues.pending_duplicates + stats.queues.open_reports, sub: `${stats.queues.pending_duplicates} duplicates · ${stats.queues.open_reports} reports` },
            ].map((kpi) => (
              <div key={kpi.label} className="bg-white rounded-2xl border border-slate-200 p-5 shadow-card">
                <p className="text-xs font-semibold text-slate-500">{kpi.label}</p>
                <p className="text-3xl font-extrabold text-slate-900 mt-1">{kpi.value}</p>
                <p className="text-[11px] text-slate-500 mt-1">{kpi.sub}</p>
              </div>
            ))}
          </div>
          <div className="p-4 rounded-2xl bg-blue-50 border border-blue-200 text-xs text-blue-900">
            {stats.verification_notice}
          </div>
          <div className="grid lg:grid-cols-2 gap-6">
            <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-card">
              <h3 className="font-bold text-slate-900 text-sm mb-4">Listings by Category</h3>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={stats.properties.by_type}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="property_type" tick={{ fontSize: 12 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#1E4ED8" radius={[8, 8, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-card">
              <h3 className="font-bold text-slate-900 text-sm mb-4">Listings by Lifecycle Status</h3>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={stats.properties.by_status}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="status" tick={{ fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#059669" radius={[8, 8, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </div>
      ) : tab === 'kyc' ? (
        <div className="space-y-4">
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
            Manual review only: inspect private documents before changing any status. Rejection or resubmission requires a clear reason.
          </div>
          {kycQueue.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-500">No owner KYC submissions.</div>
          ) : kycQueue.map((k) => (
            <div key={k.id} className="bg-white rounded-2xl border border-slate-200 p-5 shadow-card space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-bold text-slate-900">{k.owner_name} <span className="text-xs font-normal text-slate-500">({k.owner_email})</span></p>
                  <p className="text-xs text-slate-600">{k.legal_name} · {k.identity_doc_type} · {k.address_line1}, {k.city}, {k.state} {k.pincode}</p>
                  <p className="text-[11px] text-slate-500">Ref: {k.provider_reference} · Method: {k.verification_method} · Submitted: {k.submitted_at}</p>
                </div>
                <StatusBadge status={k.status} />
              </div>
              {k.rejection_reason && <p className="text-xs text-red-700">Previous reason: {k.rejection_reason}</p>}
              <div className="flex flex-wrap gap-2">
                {(k.documents || []).map((d: any) => (
                  <button key={d.id} onClick={() => openKycDoc(d.download_url)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-semibold hover:bg-slate-100">
                    <FileText className="w-3.5 h-3.5 text-brand-600" /> {d.doc_category.replace('_', ' ')} ({d.original_name})
                  </button>
                ))}
              </div>
              {['PENDING', 'UNDER_REVIEW', 'REJECTED', 'RESUBMISSION_REQUIRED'].includes(k.status) && (
                <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100">
                  <input value={reasonById[k.id] || ''} onChange={(e) => setReasonById((p) => ({ ...p, [k.id]: e.target.value }))}
                    placeholder="Reason (required for rejection / resubmission)" className="flex-1 min-w-[240px] px-3 py-2 rounded-lg border border-slate-300 text-xs" />
                  <button onClick={() => decideKyc(k.id, 'UNDER_REVIEW')} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-bold">Mark Under Review</button>
                  <button onClick={() => decideKyc(k.id, 'VERIFIED')} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold">Verify Owner</button>
                  <button onClick={() => decideKyc(k.id, 'RESUBMISSION_REQUIRED')} className="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-bold">Request Resubmission</button>
                  <button onClick={() => decideKyc(k.id, 'REJECTED')} className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-bold">Reject</button>
                </div>
              )}
            </div>
          ))}
        </div>
      ) : tab === 'properties' ? (
        <div className="space-y-4">
          <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-900">
            Per-property approval only: a VERIFIED owner KYC plus at least one photo and one private ownership document are required before you can approve a listing.
          </div>
          {propertyQueue.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-500">No property verification submissions.</div>
          ) : propertyQueue.map((v) => (
            <div key={v.id} className="bg-white rounded-2xl border border-slate-200 p-5 shadow-card space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-bold text-slate-900">{v.property_title} <span className="text-xs font-normal text-slate-500">({v.property_type})</span></p>
                  <p className="text-xs text-slate-600">Owner: {v.owner_name} · KYC: {v.owner_kyc_status} · {v.current_address} · {formatINR(v.rent)}/mo</p>
                  <p className="text-[11px] text-slate-500">Submitted: {v.submitted_at} · Photos: {(v.images || []).length}</p>
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge status={v.property_status} />
                  <StatusBadge status={v.status} />
                </div>
              </div>
              {v.rejection_reason && <p className="text-xs text-red-700">Previous reason: {v.rejection_reason}</p>}
              <div className="flex flex-wrap gap-2">
                {(v.documents || []).map((d: any) => (
                  <button key={d.id} onClick={() => viewPropertyDoc(d.download_url)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-semibold hover:bg-slate-100">
                    <FileText className="w-3.5 h-3.5 text-brand-600" /> {d.doc_type.replace('_', ' ')} ({d.original_name})
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100">
                <input value={reasonById[v.id] || ''} onChange={(e) => setReasonById((p) => ({ ...p, [v.id]: e.target.value }))}
                  placeholder="Reason (required for rejection / suspension)" className="flex-1 min-w-[240px] px-3 py-2 rounded-lg border border-slate-300 text-xs" />
                <button onClick={() => decideProperty(v.id, 'UNDER_REVIEW')} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-bold">Under Review</button>
                <button onClick={() => decideProperty(v.id, 'APPROVED')} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold">Approve Listing</button>
                <button onClick={() => decideProperty(v.id, 'REJECTED')} className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-bold">Reject</button>
                <button onClick={() => decideProperty(v.id, 'SUSPENDED')} className="px-3 py-1.5 rounded-lg bg-slate-800 text-white text-xs font-bold">Suspend</button>
              </div>
            </div>
          ))}
        </div>
      ) : tab === 'duplicates' ? (
        <div className="space-y-4">
          {duplicates.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-500">No duplicate flags in queue!</div>
          ) : duplicates.map((d) => (
            <div key={d.id} className="bg-white rounded-2xl border border-slate-200 p-5 shadow-card space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-1 rounded-full bg-red-50 text-red-700 text-xs font-bold">Similarity: {Math.round(d.score * 100)}%</span>
                  <span className="text-xs text-slate-500">Model: {d.model_version}</span>
                </div>
                {d.admin_decision ? (
                  <span className="px-2.5 py-1 rounded-full bg-slate-100 text-xs font-bold uppercase">Resolved: {d.admin_decision}</span>
                ) : (
                  <div className="flex gap-2">
                    <button onClick={() => decideDuplicate(d.id, 'not_duplicate')} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-bold">Not Duplicate (Return to Review)</button>
                    <button onClick={() => decideDuplicate(d.id, 'mark_duplicate')} className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-bold">Confirm Duplicate (Suspend)</button>
                  </div>
                )}
              </div>
              <div className="grid md:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl bg-amber-50/50 border border-amber-200">
                  <p className="text-[11px] font-bold uppercase text-amber-800 mb-2">Submitted Listing (Flagged)</p>
                  <div className="flex gap-3">
                    <img src={d.cover_url || '/uploads/seed/living-room.jpg'} alt="" className="w-24 h-20 rounded-lg object-cover shrink-0" />
                    <div className="text-xs space-y-1">
                      <p className="font-bold text-slate-900">{d.property_title}</p>
                      <p>{d.address}, {d.locality}</p>
                      <p className="font-bold text-brand-700">{formatINR(d.rent)}/mo</p>
                    </div>
                  </div>
                </div>
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                  <p className="text-[11px] font-bold uppercase text-slate-600 mb-2">Matched Existing Listing</p>
                  <div className="flex gap-3">
                    <img src={d.matched_cover_url || '/uploads/seed/living-room.jpg'} alt="" className="w-24 h-20 rounded-lg object-cover shrink-0" />
                    <div className="text-xs space-y-1">
                      <p className="font-bold text-slate-900">{d.matched_title || 'Existing listing'}</p>
                      <p>{d.matched_address}, {d.matched_locality}</p>
                      <p className="font-bold text-emerald-700">{formatINR(d.matched_rent)}/mo</p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : tab === 'reports' ? (
        <div className="space-y-3">
          {reports.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-500">No reports submitted.</div>
          ) : reports.map((r) => (
            <div key={r.id} className="bg-white rounded-2xl border border-slate-200 p-5 shadow-card flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-red-100 text-red-700 text-[11px] font-bold uppercase">{r.reason.replace('_', ' ')}</span>
                  <span className="font-bold text-sm text-slate-900">{r.property_title}</span>
                </div>
                <p className="text-xs text-slate-600 mt-1">Reported by {r.reporter_name}: “{r.notes || 'No extra notes'}”</p>
              </div>
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded-full bg-slate-100 text-[11px] font-bold uppercase">{r.status}</span>
                {r.status === 'open' && (
                  <>
                    <button onClick={() => decideReport(r.id, 'dismissed')} className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-bold">Dismiss</button>
                    <button onClick={() => decideReport(r.id, 'upheld', false)} className="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-bold">Uphold (-Trust)</button>
                    <button onClick={() => decideReport(r.id, 'upheld', true)} className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-bold">Uphold & Suspend</button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : tab === 'trust' ? (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto shadow-card">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-left text-xs text-slate-500">
              <tr><th className="p-3.5">Property</th><th className="p-3.5">Category</th><th className="p-3.5">Status</th><th className="p-3.5">Trust Score</th><th className="p-3.5">Owner</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {trustRows.map((row) => (
                <tr key={row.id}>
                  <td className="p-3.5 font-semibold text-slate-900">{row.title}</td>
                  <td className="p-3.5 capitalize text-xs">{row.property_type}</td>
                  <td className="p-3.5"><StatusBadge status={row.status} /></td>
                  <td className="p-3.5 font-extrabold text-brand-700">{row.score ?? 0}/100</td>
                  <td className="p-3.5 text-xs text-slate-600">{row.owner_name}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : tab === 'models' && modelsData ? (
        <div className="space-y-4">
          <div className="p-4 rounded-2xl bg-white border border-slate-200 flex items-center justify-between">
            <div>
              <p className="font-bold text-sm text-slate-900">Python FastAPI AI Service Status</p>
              <p className="text-xs text-slate-500">{modelsData.ai_service_url} (Graceful local JS fallback always enabled)</p>
            </div>
            <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold ${modelsData.ai_service_online ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
              {modelsData.ai_service_online ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
              {modelsData.ai_service_online ? 'Live Connected' : 'Fallback Mode Active'}
            </span>
          </div>
          <div className="grid md:grid-cols-2 gap-4">
            {modelsData.models.map((m: any) => (
              <div key={m.id} className="bg-white rounded-2xl border border-slate-200 p-5 shadow-card space-y-2">
                <div className="flex justify-between">
                  <h3 className="font-bold text-slate-900">{m.name}</h3>
                  <span className="text-xs font-mono px-2 py-0.5 rounded bg-blue-50 text-brand-700">{m.version}</span>
                </div>
                <p className="text-xs text-slate-600">{m.algorithm}</p>
                <p className="text-[11px] text-slate-500 italic">{m.dataset_note}</p>
                <div className="grid grid-cols-3 gap-2 pt-2">
                  {Object.entries(m.metrics || {}).slice(0, 3).map(([k, v]: any) => (
                    <div key={k} className="p-2 rounded-lg bg-slate-50 text-center">
                      <p className="text-[10px] uppercase text-slate-500">{k}</p>
                      <p className="text-sm font-extrabold text-slate-900">{String(v)}</p>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : tab === 'users' ? (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto shadow-card">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-left text-xs text-slate-500">
                <tr><th className="p-3.5">User</th><th className="p-3.5">Role</th><th className="p-3.5">Status</th><th className="p-3.5">KYC</th><th className="p-3.5">Listings</th><th className="p-3.5">Sessions</th><th className="p-3.5">Action</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="p-3.5"><p className="font-bold text-slate-900">{u.name}</p><p className="text-xs text-slate-500">{u.email || u.mobile}</p></td>
                    <td className="p-3.5 capitalize text-xs font-semibold">{u.role}</td>
                    <td className="p-3.5"><span className={`px-2 py-0.5 rounded-full text-[11px] font-bold uppercase ${u.status === 'active' ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>{u.status}</span></td>
                    <td className="p-3.5"><StatusBadge status={u.kyc_status || 'NOT_SUBMITTED'} /></td>
                    <td className="p-3.5 text-xs">{u.listing_count}</td>
                    <td className="p-3.5 text-xs">{u.active_sessions}</td>
                    <td className="p-3.5 flex flex-wrap gap-1.5">
                      <button onClick={() => showSessions(u.id)} className="px-2.5 py-1 rounded-lg border border-slate-300 text-xs font-semibold hover:bg-slate-50">Sessions</button>
                      <button onClick={() => revokeSessions(u.id)} className="px-2.5 py-1 rounded-lg border border-red-200 text-red-600 text-xs font-semibold hover:bg-red-50">Revoke</button>
                      {u.role !== 'admin' && (
                        <button onClick={() => toggleUserStatus(u.id, u.status === 'active' ? 'suspended' : 'active')}
                          className="px-2.5 py-1 rounded-lg border border-slate-300 text-xs font-semibold hover:bg-slate-50">
                          {u.status === 'active' ? 'Suspend' : 'Reinstate'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {sessionsFor && (
            <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-card space-y-2">
              <div className="flex justify-between items-center">
                <h3 className="font-bold text-slate-900 text-sm">Sessions for {users.find((u) => u.id === sessionsFor)?.name}</h3>
                <button onClick={() => setSessionsFor(null)} className="text-xs text-slate-500 hover:underline">Close</button>
              </div>
              {sessions.length === 0 ? <p className="text-xs text-slate-500">No sessions.</p> : sessions.map((s) => (
                <div key={s.id} className="p-2.5 rounded-lg bg-slate-50 text-xs flex flex-wrap justify-between gap-2">
                  <span className="font-mono">{s.session_id.slice(0, 12)} · {s.ip_address || 'unknown IP'}</span>
                  <span>{s.created_at} → {s.expires_at} · {s.revoked_at ? 'REVOKED' : 'ACTIVE'}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : tab === 'security' ? (
        <div className="grid md:grid-cols-2 gap-6">
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-card space-y-4">
            <h3 className="font-bold text-slate-900 flex items-center gap-2"><KeyRound className="w-4 h-4 text-brand-600" /> Admin MFA (TOTP)</h3>
            <p className="text-xs text-slate-600">
              MFA is strongly recommended for all administrator accounts. Once enabled, a 6-digit authenticator code is required at admin sign-in.
            </p>
            <button onClick={setupMfa} className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-brand-600">
              Generate Authenticator Secret
            </button>
            {mfaSecret && (
              <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs space-y-2">
                <p>Add this secret to Google Authenticator / Authy: <strong className="font-mono break-all">{mfaSecret}</strong></p>
                <div className="flex gap-2">
                  <input maxLength={6} value={mfaTotp} onChange={(e) => setMfaTotp(e.target.value)} placeholder="6-digit code" className="flex-1 px-3 py-2 rounded-lg border border-slate-300" />
                  <button onClick={enableMfa} className="px-3 py-2 rounded-lg bg-emerald-600 text-white font-bold">Enable MFA</button>
                </div>
              </div>
            )}
            <div className="border-t border-slate-100 pt-3 space-y-2">
              <p className="text-xs font-semibold text-slate-700">Disable MFA (password + current code)</p>
              <input type="password" value={mfaDisable.password} onChange={(e) => setMfaDisable((p) => ({ ...p, password: e.target.value }))} placeholder="Admin password" className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs" />
              <input maxLength={6} value={mfaDisable.totp} onChange={(e) => setMfaDisable((p) => ({ ...p, totp: e.target.value }))} placeholder="6-digit code" className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs" />
              <button onClick={disableMfa} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-200 text-red-600 text-xs font-bold hover:bg-red-50"><LogOut className="w-3.5 h-3.5" /> Disable MFA</button>
            </div>
          </div>
          <form onSubmit={provisionAdmin} className="bg-white rounded-2xl border border-slate-200 p-6 shadow-card space-y-4">
            <h3 className="font-bold text-slate-900">Provision Additional Administrator</h3>
            <p className="text-xs text-slate-600">No public admin registration exists. Only an authenticated administrator can create another admin.</p>
            <input required value={newAdmin.name} onChange={(e) => setNewAdmin((p) => ({ ...p, name: e.target.value }))} placeholder="Full name" className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs" />
            <input required type="email" value={newAdmin.email} onChange={(e) => setNewAdmin((p) => ({ ...p, email: e.target.value }))} placeholder="admin@example.com" className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs" />
            <input required type="password" minLength={10} value={newAdmin.password} onChange={(e) => setNewAdmin((p) => ({ ...p, password: e.target.value }))} placeholder="Strong password (min 10 chars, Aa1!)" className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs" />
            <button type="submit" className="w-full py-2.5 rounded-xl bg-brand-600 text-white text-xs font-bold hover:bg-brand-700">Create Administrator</button>
          </form>
        </div>
      ) : (
        <div className="space-y-4">
          <h3 className="font-bold text-slate-900 text-sm">Privileged Admin Audit Trail</h3>
          <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto shadow-card">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-left text-slate-500">
                <tr><th className="p-3">Time</th><th className="p-3">Admin</th><th className="p-3">Action</th><th className="p-3">Entity</th><th className="p-3">Reason</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {adminAuditLogs.map((l) => (
                  <tr key={l.id}>
                    <td className="p-3 text-slate-500 whitespace-nowrap">{l.created_at}</td>
                    <td className="p-3 font-medium">{l.admin_name || l.admin_email || l.admin_id || 'system'}</td>
                    <td className="p-3 font-mono font-bold text-brand-700">{l.action}</td>
                    <td className="p-3 text-slate-600">{l.entity_type} {l.entity_id ? `(${String(l.entity_id).slice(0, 12)})` : ''}</td>
                    <td className="p-3 text-slate-600">{l.reason || (l.after && l.after.reason) || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h3 className="font-bold text-slate-900 text-sm pt-2">All Platform Audit Logs</h3>
          <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto shadow-card">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-left text-slate-500">
                <tr><th className="p-3">Time</th><th className="p-3">Actor</th><th className="p-3">Action</th><th className="p-3">Entity</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs.map((l) => (
                  <tr key={l.id}>
                    <td className="p-3 text-slate-500 whitespace-nowrap">{l.created_at}</td>
                    <td className="p-3 font-medium">{l.actor_name || l.actor_role || 'system'}</td>
                    <td className="p-3 font-mono font-bold text-brand-700">{l.action}</td>
                    <td className="p-3 text-slate-600">{l.entity_type} {l.entity_id ? `(${String(l.entity_id).slice(0, 12)})` : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
