import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldCheck, Mail, Smartphone, ArrowRight, KeyRound, Info } from 'lucide-react';
import { api, getApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

export default function AuthPage() {
  const navigate = useNavigate();
  const { loginWithSession } = useAuth();
  const toast = useToast();

  const [mode, setMode] = useState<'signin' | 'register' | 'otp'>('signin');
  const [role, setRole] = useState<'tenant' | 'owner'>('tenant');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [mobile, setMobile] = useState('');
  const [password, setPassword] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otp, setOtp] = useState('');
  const [sandboxOtp, setSandboxOtp] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const routeAfterLogin = (userRole: string) => {
    if (userRole === 'admin') navigate('/admin/dashboard');
    else if (userRole === 'owner') navigate('/owner/dashboard');
    else navigate('/tenant/dashboard');
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const endpoint = mode === 'register' ? '/auth/register' : '/auth/login';
      const payload = mode === 'register' ? { name, email, mobile, password, role } : { email, password };
      const res = await api.post(endpoint, payload);
      const { accessToken, refreshToken, user } = res.data.data;
      loginWithSession(accessToken, refreshToken, user);
      toast.success(`Welcome, ${user.name.split(' ')[0]}!`);
      routeAfterLogin(user.role);
    } catch (err) {
      setError(getApiError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await api.post('/auth/otp/request', { mobile, role });
      setOtpSent(true);
      if (res.data.data.dev_otp) setSandboxOtp(res.data.data.dev_otp);
      toast.info(res.data.data.sandbox_note || 'OTP generated in Sandbox mode');
    } catch (err) {
      setError(getApiError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await api.post('/auth/otp/verify', { mobile, otp, role, name: name || undefined });
      const { accessToken, refreshToken, user } = res.data.data;
      loginWithSession(accessToken, refreshToken, user);
      toast.success('Signed in via OTP!');
      routeAfterLogin(user.role);
    } catch (err) {
      setError(getApiError(err));
    } finally {
      setLoading(false);
    }
  };

  const quickFill = (demoEmail: string, demoPass: string) => {
    setMode('signin');
    setEmail(demoEmail);
    setPassword(demoPass);
    setError('');
  };

  return (
    <div className="min-h-[82vh] flex items-center justify-center px-4 py-12">
      <div className="max-w-4xl w-full grid md:grid-cols-5 bg-white rounded-3xl border border-slate-200 shadow-elevated overflow-hidden">
        {/* Left brand panel */}
        <div className="md:col-span-2 bg-gradient-to-br from-slate-900 via-brand-900 to-brand-700 text-white p-8 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2.5 mb-8">
              <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center">
                <ShieldCheck className="w-5 h-5 text-emerald-400" />
              </div>
              <span className="text-xl font-extrabold">RentPlus</span>
            </div>
            <h2 className="text-2xl font-extrabold leading-tight">
              Trust-first access for Owners, Tenants & Admins.
            </h2>
            <p className="text-sm text-blue-100 mt-3 leading-relaxed">
              Sign in to chat directly with owners, book house tours, post ratings & comments, manage listings, or verify documents.
            </p>
          </div>

          <div className="mt-8 p-4 rounded-2xl bg-white/10 border border-white/15 space-y-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-300">
              <Info className="w-3.5 h-3.5" /> Sandbox Demo Accounts
            </div>
            <button onClick={() => quickFill('ananya@tenant.local', 'Tenant@123')} className="w-full text-left px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-xs transition-colors">
              <strong>Tenant:</strong> ananya@tenant.local / Tenant@123
            </button>
            <button onClick={() => quickFill('rajesh@owner.local', 'Owner@123')} className="w-full text-left px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-xs transition-colors">
              <strong>Owner (Verified):</strong> rajesh@owner.local / Owner@123
            </button>
            <button onClick={() => quickFill('admin@rentplus.local', 'Admin@123')} className="w-full text-left px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-xs transition-colors">
              <strong>Admin:</strong> admin@rentplus.local / Admin@123
            </button>
          </div>
        </div>

        {/* Right form panel */}
        <div className="md:col-span-3 p-6 sm:p-10">
          {/* Tabs */}
          <div className="flex rounded-xl bg-slate-100 p-1 mb-6">
            <button
              onClick={() => { setMode('signin'); setError(''); }}
              className={`flex-1 py-2 rounded-lg text-xs font-bold transition-colors ${mode === 'signin' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
            >
              Sign In
            </button>
            <button
              onClick={() => { setMode('register'); setError(''); }}
              className={`flex-1 py-2 rounded-lg text-xs font-bold transition-colors ${mode === 'register' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
            >
              Create Account
            </button>
            <button
              onClick={() => { setMode('otp'); setError(''); setOtpSent(false); }}
              className={`flex-1 py-2 rounded-lg text-xs font-bold transition-colors ${mode === 'otp' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
            >
              Mobile OTP
            </button>
          </div>

          {error && (
            <div className="mb-4 p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700">
              {error}
            </div>
          )}

          {mode !== 'otp' ? (
            <form onSubmit={handlePasswordSubmit} className="space-y-4">
              {mode === 'register' && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">I am joining as</label>
                    <div className="grid grid-cols-2 gap-2">
                      {(['tenant', 'owner'] as const).map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setRole(r)}
                          className={`py-2.5 rounded-xl border text-xs font-bold capitalize transition-colors ${
                            role === r ? 'bg-brand-50 border-brand-600 text-brand-700' : 'border-slate-200 text-slate-600'
                          }`}
                        >
                          {r === 'tenant' ? 'Tenant (Searching)' : 'Property Owner'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">Full Name</label>
                    <input
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Your full name"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-brand-500 focus:outline-none"
                    />
                  </div>
                </>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Email Address</label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                  <input
                    required
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-brand-500 focus:outline-none"
                  />
                </div>
              </div>

              {mode === 'register' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">Mobile Number (optional)</label>
                  <div className="relative">
                    <Smartphone className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                    <input
                      value={mobile}
                      onChange={(e) => setMobile(e.target.value)}
                      placeholder="+919876543210"
                      className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-brand-500 focus:outline-none"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Password</label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                  <input
                    required
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'register' ? 'Minimum 6 characters' : 'Enter your password'}
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-brand-500 focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-bold shadow-sm flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {loading ? 'Please wait…' : mode === 'register' ? 'Create Account' : 'Sign In'}
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          ) : (
            <div className="space-y-4">
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
                <strong>Sandbox SMS Mode:</strong> Real SMS gateway is not connected. OTP is hashed in SQLite and returned in dev mode for testing.
              </div>
              {!otpSent ? (
                <form onSubmit={handleRequestOtp} className="space-y-4">
                  <div className="grid grid-cols-2 gap-2">
                    {(['tenant', 'owner'] as const).map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setRole(r)}
                        className={`py-2 rounded-xl border text-xs font-bold capitalize ${role === r ? 'bg-brand-50 border-brand-600 text-brand-700' : 'border-slate-200 text-slate-600'}`}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                  <input
                    required
                    value={mobile}
                    onChange={(e) => setMobile(e.target.value)}
                    placeholder="Enter 10-digit mobile (e.g. 9876543210)"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-brand-500 focus:outline-none"
                  />
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Your name (if new account)"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-brand-500 focus:outline-none"
                  />
                  <button type="submit" disabled={loading} className="w-full py-3 rounded-xl bg-brand-600 text-white text-sm font-bold hover:bg-brand-700">
                    {loading ? 'Sending OTP…' : 'Request Sandbox OTP'}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleVerifyOtp} className="space-y-4">
                  {sandboxOtp && (
                    <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                      Sandbox OTP generated: <strong className="text-base tracking-widest ml-1">{sandboxOtp}</strong>
                    </div>
                  )}
                  <input
                    required
                    maxLength={6}
                    value={otp}
                    onChange={(e) => setOtp(e.target.value)}
                    placeholder="Enter 6-digit OTP"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm tracking-widest text-center font-bold focus:ring-2 focus:ring-brand-500 focus:outline-none"
                  />
                  <button type="submit" disabled={loading} className="w-full py-3 rounded-xl bg-emerald-600 text-white text-sm font-bold hover:bg-emerald-700">
                    {loading ? 'Verifying…' : 'Verify & Sign In'}
                  </button>
                  <button type="button" onClick={() => setOtpSent(false)} className="w-full text-xs text-slate-500 hover:underline">
                    Change mobile number / resend
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
