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
import { useToast } from '../context/ToastContext';
import { formatINR } from '../types';

type Tab = 'overview' | 'verifications' | 'duplicates' | 'reports' | 'trust' | 'models' | 'users' | 'audit';

export default function AdminDashboard() {
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('overview');
  const [stats, setStats] = useState<any>(null);
  const [verifications, setVerifications] = useState<{ owners: any[]; properties: any[] }>({ owners: [], properties: [] });
  const [duplicates, setDuplicates] = useState<any[]>([]);
  const [reports, setReports] = useState<any[]>([]);
  const [trustRows, setTrustRows] = useState<any[]>([]);
  const [modelsData, setModelsData] = useState<any>(null);
  const [users, setUsers] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [st, vr, dp, rp, tr, md, us, al] = await Promise.all([
        api.get('/admin/dashboard/stats'),
        api.get('/admin/verifications'),
        api.get('/admin/duplicates'),
        api.get('/admin/reports'),
        api.get('/admin/trust-scores'),
        api.get('/admin/models'),
        api.get('/admin/users'),
        api.get('/admin/audit-logs'),
      ]);
      setStats(st.data.data);
      setVerifications(vr.data.data);
      setDuplicates(dp.data.data || []);
      setReports(rp.data.data || []);
      setTrustRows(tr.data.data || []);
      setModelsData(md.data.data);
      setUsers(us.data.data || []);
      setAuditLogs(al.data.data || []);
    } catch (err) {
      toast.error(getApiError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const decideVerification = async (id: string, type: 'owner' | 'property', decision: 'approved' | 'rejected') => {
    try {
      await api.post(`/admin/verifications/${id}/decision`, { type, decision });
      toast.success(`${type === 'owner' ? 'Owner eKYC' : 'Ownership proof'} ${decision}!`);
      loadAll();
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const viewSignedDoc = async (propertyId: string, docId: string) => {
    try {
      const res = await api.get(`/properties/${propertyId}/documents/${docId}/sign-url`);
      window.open(res.data.data.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const decideDuplicate = async (id: string, decision: 'mark_duplicate' | 'not_duplicate') => {
    try {
      await api.post(`/admin/duplicates/${id}/decision`, { decision });
      toast.success(`Duplicate marked as ${decision.replace('_', ' ')}`);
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

  const runAvailabilitySweep = async () => {
    try {
      const res = await api.post('/admin/jobs/availability-sweep');
      toast.info(`Availability sweep completed. Flagged ${res.data.data.flagged_count} stale listing(s).`);
      loadAll();
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const tabs: Array<{ id: Tab; label: string; icon: any; badge?: number }> = [
    { id: 'overview', label: 'Analytics', icon: BarChart3 },
    { id: 'verifications', label: 'Verifications', icon: ShieldCheck, badge: (stats?.queues?.pending_owners || 0) + (stats?.queues?.pending_properties || 0) },
    { id: 'duplicates', label: 'Duplicates', icon: CopyCheck, badge: stats?.queues?.pending_duplicates || 0 },
    { id: 'reports', label: 'Reports', icon: Flag, badge: stats?.queues?.open_reports || 0 },
    { id: 'trust', label: 'Trust Scores', icon: CheckCircle2 },
    { id: 'models', label: 'AI Models', icon: Cpu },
    { id: 'users', label: 'Users', icon: Users },
    { id: 'audit', label: 'Audit Logs', icon: ScrollText },
  ];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-extrabold text-slate-900">Admin Moderation & AI Console</h1>
            <span className="px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-bold">
              Sandbox Mode
            </span>
          </div>
          <p className="text-sm text-slate-500 mt-0.5">Verify owners & ownership proofs, resolve AI duplicate flags, review tenant reports, and monitor fair-rent metrics.</p>
        </div>
        <button onClick={runAvailabilitySweep} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-brand-600 transition-colors">
          <RefreshCw className="w-3.5 h-3.5" /> Run Availability Freshness Sweep
        </button>
      </div>

      {/* Tab bar */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-colors ${
              tab === t.id ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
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
              { label: 'Total Users', value: stats.users.total, sub: `${stats.users.owners} owners · ${stats.users.tenants} tenants` },
              { label: 'Avg Trust Score', value: `${stats.avg_trust_score}/100`, sub: 'Across all SQLite listings' },
              { label: 'Pending Verifications', value: stats.queues.pending_owners + stats.queues.pending_properties, sub: `${stats.queues.pending_owners} owner · ${stats.queues.pending_properties} property` },
              { label: 'Flagged Queues', value: stats.queues.pending_duplicates + stats.queues.open_reports, sub: `${stats.queues.pending_duplicates} duplicates · ${stats.queues.open_reports} reports` },
            ].map((kpi) => (
              <div key={kpi.label} className="bg-white rounded-2xl border border-slate-200 p-5 shadow-card">
                <p className="text-xs font-semibold text-slate-500">{kpi.label}</p>
                <p className="text-3xl font-extrabold text-slate-900 mt-1">{kpi.value}</p>
                <p className="text-[11px] text-slate-500 mt-1">{kpi.sub}</p>
              </div>
            ))}
          </div>

          <div className="grid lg:grid-cols-2 gap-6">
            <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-card">
              <h3 className="font-bold text-slate-900 text-sm mb-4">Listings by Category (Houses, Hostels, PGs & Lease)</h3>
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
      ) : tab === 'verifications' ? (
        <div className="space-y-6">
          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-card space-y-3">
            <h3 className="font-bold text-slate-900">Owner Identity Verifications (Sandbox eKYC)</h3>
            {verifications.owners.map((iv) => (
              <div key={iv.id} className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="font-bold text-sm text-slate-900">{iv.owner_name} <span className="text-xs font-normal text-slate-500">({iv.reference_id})</span></p>
                  <p className="text-xs text-slate-600">{iv.notes}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded-full bg-white border text-[11px] font-bold uppercase">{iv.status}</span>
                  {(iv.status === 'pending' || iv.status === 'under_review') && (
                    <>
                      <button onClick={() => decideVerification(iv.id, 'owner', 'approved')} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold">Approve</button>
                      <button onClick={() => decideVerification(iv.id, 'owner', 'rejected')} className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-bold">Reject</button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-card space-y-3">
            <h3 className="font-bold text-slate-900">Property Ownership Proof Queue</h3>
            {verifications.properties.map((ov) => (
              <div key={ov.id} className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="font-bold text-sm text-slate-900">{ov.property_title}</p>
                  <p className="text-xs text-slate-600">Owner: {ov.owner_name} · {ov.locality} · {formatINR(ov.rent)}/mo</p>
                </div>
                <div className="flex items-center gap-2">
                  {ov.doc_id && (
                    <button onClick={() => viewSignedDoc(ov.property_id, ov.doc_id)} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold hover:bg-slate-100">
                      <FileText className="w-3.5 h-3.5 text-brand-600" /> View Proof
                    </button>
                  )}
                  <span className="px-2 py-0.5 rounded-full bg-white border text-[11px] font-bold uppercase">{ov.status}</span>
                  {(ov.status === 'pending' || ov.status === 'under_review') && (
                    <>
                      <button onClick={() => decideVerification(ov.id, 'property', 'approved')} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold">Approve</button>
                      <button onClick={() => decideVerification(ov.id, 'property', 'rejected')} className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-bold">Reject</button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : tab === 'duplicates' ? (
        <div className="space-y-4">
          {duplicates.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-500">No duplicate flags in queue!</div>
          ) : (
            duplicates.map((d) => (
              <div key={d.id} className="bg-white rounded-2xl border border-slate-200 p-5 shadow-card space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="px-2.5 py-1 rounded-full bg-red-50 text-red-700 text-xs font-bold">
                      Similarity Score: {Math.round(d.score * 100)}%
                    </span>
                    <span className="text-xs text-slate-500">Model: {d.model_version}</span>
                  </div>
                  {d.admin_decision ? (
                    <span className="px-2.5 py-1 rounded-full bg-slate-100 text-xs font-bold uppercase">Resolved: {d.admin_decision}</span>
                  ) : (
                    <div className="flex gap-2">
                      <button onClick={() => decideDuplicate(d.id, 'not_duplicate')} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold">Not Duplicate (Approve)</button>
                      <button onClick={() => decideDuplicate(d.id, 'mark_duplicate')} className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-bold">Confirm Duplicate (Unpublish)</button>
                    </div>
                  )}
                </div>

                {/* Side-by-side comparison */}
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
            ))
          )}
        </div>
      ) : tab === 'reports' ? (
        <div className="space-y-3">
          {reports.length === 0 ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-500">No reports submitted.</div>
          ) : (
            reports.map((r) => (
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
                      <button onClick={() => decideReport(r.id, 'upheld', true)} className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-bold">Uphold & Unpublish</button>
                    </>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      ) : tab === 'trust' ? (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto shadow-card">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-left text-xs text-slate-500">
              <tr>
                <th className="p-3.5">Property</th>
                <th className="p-3.5">Category</th>
                <th className="p-3.5">Status</th>
                <th className="p-3.5">Trust Score</th>
                <th className="p-3.5">Owner</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {trustRows.map((row) => (
                <tr key={row.id}>
                  <td className="p-3.5 font-semibold text-slate-900">{row.title}</td>
                  <td className="p-3.5 capitalize text-xs">{row.property_type}</td>
                  <td className="p-3.5 capitalize text-xs">{row.status.replace(/_/g, ' ')}</td>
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
        <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto shadow-card">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-left text-xs text-slate-500">
              <tr>
                <th className="p-3.5">User</th>
                <th className="p-3.5">Role</th>
                <th className="p-3.5">Status</th>
                <th className="p-3.5">Listings</th>
                <th className="p-3.5">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="p-3.5">
                    <p className="font-bold text-slate-900">{u.name}</p>
                    <p className="text-xs text-slate-500">{u.email || u.mobile}</p>
                  </td>
                  <td className="p-3.5 capitalize text-xs font-semibold">{u.role}</td>
                  <td className="p-3.5">
                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold uppercase ${u.status === 'active' ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>
                      {u.status}
                    </span>
                  </td>
                  <td className="p-3.5 text-xs">{u.listing_count}</td>
                  <td className="p-3.5">
                    {u.role !== 'admin' && (
                      <button
                        onClick={() => toggleUserStatus(u.id, u.status === 'active' ? 'suspended' : 'active')}
                        className="px-3 py-1 rounded-lg border border-slate-300 text-xs font-semibold hover:bg-slate-50"
                      >
                        {u.status === 'active' ? 'Suspend' : 'Reinstate'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto shadow-card">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-left text-slate-500">
              <tr>
                <th className="p-3">Time</th>
                <th className="p-3">Actor</th>
                <th className="p-3">Action</th>
                <th className="p-3">Entity</th>
              </tr>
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
      )}
    </div>
  );
}
