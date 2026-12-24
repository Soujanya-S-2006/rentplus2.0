import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ShieldAlert, Lock, ArrowRight } from 'lucide-react';
import { api, getApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

export default function AdminLoginPage() {
  const navigate = useNavigate();
  const { loginWithSession } = useAuth();
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await api.post('/auth/admin/login', {
        email,
        password,
        ...(totp ? { totp } : {}),
      });
      const { user } = res.data.data;
      loginWithSession(user);
      toast.success('Administrator session started.');
      navigate('/admin/dashboard');
    } catch (err) {
      setError(getApiError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[82vh] flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md bg-white rounded-3xl border border-slate-200 shadow-elevated p-8">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-11 h-11 rounded-2xl bg-slate-900 flex items-center justify-center">
            <ShieldAlert className="w-6 h-6 text-amber-400" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-slate-900">RentPlus Administration</h1>
            <p className="text-xs text-slate-500">Restricted platform operator access</p>
          </div>
        </div>

        <div className="mb-5 p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 leading-relaxed">
          Administrator accounts are provisioned via the server CLI (<code>npm run create-admin</code>).
          Public registration and tenant/owner login cannot grant admin privileges.
        </div>

        {error && (
          <div className="mb-4 p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700">{error}</div>
        )}

        <form onSubmit={submit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Admin Email</label>
            <input required type="email" value={email} onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@your-domain.com" className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">Password</label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
              <input required type="password" value={password} onChange={(e) => setPassword(e.target.value)}
                placeholder="Admin password" className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Authenticator Code <span className="font-normal text-slate-400">(required if MFA enabled)</span>
            </label>
            <input inputMode="numeric" maxLength={6} value={totp} onChange={(e) => setTotp(e.target.value)}
              placeholder="6-digit TOTP" className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm tracking-widest" />
          </div>
          <button type="submit" disabled={loading}
            className="w-full py-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-60">
            {loading ? 'Verifying…' : 'Sign In as Administrator'}
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>

        <div className="mt-5 text-center">
          <Link to="/auth" className="text-xs text-brand-600 font-medium hover:underline">
            ← Tenant / Owner sign in
          </Link>
        </div>
      </div>
    </div>
  );
}
