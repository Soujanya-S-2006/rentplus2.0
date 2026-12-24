import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { ShieldCheck, Mail, Smartphone, ArrowRight, KeyRound, Info } from 'lucide-react';
import { api, getApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

export default function AuthPage() {
  const navigate = useNavigate();
  const { user, loginWithSession, refreshUser } = useAuth();
  const toast = useToast();

  const [mode, setMode] = useState<'signin' | 'register' | 'otp' | 'verify'>('signin');
  const [role, setRole] = useState<'tenant' | 'owner'>('tenant');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [mobile, setMobile] = useState('');
  const [password, setPassword] = useState('');
  const [consent, setConsent] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  const [otp, setOtp] = useState('');
  const [sandboxOtp, setSandboxOtp] = useState('');
  const [verifyToken, setVerifyToken] = useState('');
  const [devVerifyUrl, setDevVerifyUrl] = useState('');
  const [forgotMode, setForgotMode] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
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
      if (mode === 'register') {
        const res = await api.post(`/auth/register/${role}`, {
          name,
          email,
          mobile,
          password,
          consent_accepted: consent || undefined,
        });
        const { user, verification } = res.data.data;
        loginWithSession(user);
        setSandboxOtp(verification?.dev_otp || '');
        setDevVerifyUrl(verification?.dev_verification_url || '');
        setVerifyToken(verification?.dev_verification_url?.split('token=')[1] || '');
        setMode('verify');
        toast.success('Account created. Please verify your email and mobile number.');
        return;
      }
      const res = await api.post('/auth/login', { email, password });
      const { user } = res.data.data;
      loginWithSession(user);
      toast.success(`Welcome, ${user.name.split(' ')[0]}!`);
      routeAfterLogin(user.role);
    } catch (err) {
      setError(getApiError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await api.post('/auth/password/forgot', { email: forgotEmail });
      toast.success('If an account exists for that email, a password reset link has been sent.');
      setForgotMode(false);
    } catch (err) {
      setError(getApiError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyEmail = async () => {
    setError('');
    setLoading(true);
    try {
      await api.post('/auth/email/verify', { token: verifyToken });
      toast.success('Email address verified.');
      setVerifyToken('');
      await api.post('/auth/email/resend').catch(() => {});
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
      const res = await api.post('/auth/otp/request', { mobile });
      setOtpSent(true);
      if (res.data.data.dev_otp) setSandboxOtp(res.data.data.dev_otp);
      toast.info(res.data.data.sandbox_note || 'OTP sent to your registered mobile number');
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
      const res = await api.post('/auth/otp/verify', { mobile, otp, sign_in: mode === 'otp' });
      if (mode === 'verify') {
        toast.success('Mobile number verified.');
        await refreshUser();
        navigate(role === 'owner' ? '/owner/dashboard' : '/tenant/dashboard');
      } else {
        const { user } = res.data.data;
        loginWithSession(user);
        toast.success('Signed in via OTP!');
        routeAfterLogin(user.role);
      }
    } catch (err) {
      setError(getApiError(err));
    } finally {
      setLoading(false);
    }
  };

  const quickFill = (demoEmail: string, demoPass: string) => {
    setMode('signin');
    setForgotMode(false);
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
              Trust-first access for Owners & Tenants.
            </h2>
            <p className="text-sm text-blue-100 mt-3 leading-relaxed">
              Sign in to chat directly with owners, book house tours, post ratings & comments, or manage verified listings.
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
            <p className="text-[11px] text-blue-100 leading-relaxed pt-1">
              Administrator accounts are provisioned server-side only. No public admin signup or demo admin password is exposed.
            </p>
            <Link to="/admin/login" className="inline-block text-xs font-semibold text-amber-300 hover:underline pt-1">
              Administrator sign in →
            </Link>
          </div>
        </div>

        {/* Right form panel */}
        <div className="md:col-span-3 p-6 sm:p-10">
          <div className="flex rounded-xl bg-slate-100 p-1 mb-6">
            {([
              ['signin', 'Sign In'],
              ['register', 'Create Account'],
              ['otp', 'Mobile OTP'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                onClick={() => { setMode(key); setForgotMode(false); setError(''); setOtpSent(false); }}
                className={`flex-1 py-2 rounded-lg text-xs font-bold transition-colors ${mode === key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
              >
                {label}
              </button>
            ))}
          </div>

          {error && (
            <div className="mb-4 p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700">
              {error}
            </div>
          )}

          {mode === 'verify' ? (
            <div className="space-y-4">
              <h3 className="text-lg font-bold text-slate-900">Verify your contact details</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Both email and mobile verification are required before listing a property or contacting owners.
              </p>
              {sandboxOtp && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                  Sandbox OTP: <strong className="text-base tracking-widest ml-1">{sandboxOtp}</strong>
                </div>
              )}
              {devVerifyUrl && (
                <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-800 break-all">
                  Sandbox verification link: <code>{devVerifyUrl}</code>
                </div>
              )}
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-700">Email verification token</label>
                <input
                  value={verifyToken}
                  onChange={(e) => setVerifyToken(e.target.value)}
                  placeholder="Paste token from verification link"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
                />
                <button type="button" disabled={loading || !verifyToken} onClick={handleVerifyEmail}
                  className="w-full py-2.5 rounded-xl bg-brand-600 text-white text-sm font-bold hover:bg-brand-700 disabled:opacity-60">
                  Verify Email
                </button>
              </div>
              <div className="space-y-2 border-t border-slate-100 pt-3">
                <label className="block text-xs font-semibold text-slate-700">Mobile OTP</label>
                <input
                  maxLength={6} value={otp} onChange={(e) => setOtp(e.target.value)}
                  placeholder="6-digit OTP" className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm tracking-widest"
                />
                <button type="button" disabled={loading || otp.length !== 6} onClick={handleVerifyOtp}
                  className="w-full py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-bold hover:bg-emerald-700 disabled:opacity-60">
                  Verify Mobile
                </button>
              </div>
              <button type="button" onClick={() => routeAfterLogin(user?.role || role)}
                className="w-full text-xs text-slate-500 hover:underline">
                Continue to dashboard
              </button>
            </div>
          ) : forgotMode ? (
            <form onSubmit={handleForgot} className="space-y-4">
              <h3 className="text-lg font-bold text-slate-900">Reset your password</h3>
              <p className="text-xs text-slate-600">Enter your account email and we will send a time-limited reset link.</p>
              <input required type="email" value={forgotEmail} onChange={(e) => setForgotEmail(e.target.value)}
                placeholder="you@example.com" className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
              <button type="submit" disabled={loading} className="w-full py-3 rounded-xl bg-brand-600 text-white text-sm font-bold hover:bg-brand-700">
                Send Reset Link
              </button>
              <button type="button" onClick={() => setForgotMode(false)} className="w-full text-xs text-slate-500 hover:underline">
                Back to sign in
              </button>
            </form>
          ) : mode !== 'otp' ? (
            <form onSubmit={handlePasswordSubmit} className="space-y-4">
              {mode === 'register' && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">I am joining as</label>
                    <div className="grid grid-cols-2 gap-2">
                      {(['tenant', 'owner'] as const).map((r) => (
                        <button
                          key={r} type="button" onClick={() => setRole(r)}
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
                    <input required value={name} onChange={(e) => setName(e.target.value)}
                      placeholder="Your full name" className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-brand-500 focus:outline-none" />
                  </div>
                </>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Email Address</label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                  <input required type="email" value={email} onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com" className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-brand-500 focus:outline-none" />
                </div>
              </div>

              {mode === 'register' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">Mobile Number</label>
                  <div className="relative">
                    <Smartphone className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                    <input required value={mobile} onChange={(e) => setMobile(e.target.value)}
                      placeholder="10-digit mobile (e.g. 9876543210)"
                      className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-brand-500 focus:outline-none" />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Password</label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                  <input required type="password" value={password} onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'register' ? 'Min 10 chars: Aa1!…' : 'Enter your password'}
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-brand-500 focus:outline-none" />
                </div>
                {mode === 'register' && (
                  <p className="text-[11px] text-slate-500 mt-1">At least 10 characters with uppercase, lowercase, digit and symbol.</p>
                )}
              </div>

              {mode === 'register' && (
                <label className="flex items-start gap-2 text-xs text-slate-600">
                  <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5" />
                  I consent to RentPlus processing my account and verification data under the privacy policy.
                </label>
              )}

              <button type="submit" disabled={loading}
                className="w-full py-3 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-bold shadow-sm flex items-center justify-center gap-2 disabled:opacity-60">
                {loading ? 'Please wait…' : mode === 'register' ? 'Create Account' : 'Sign In'}
                <ArrowRight className="w-4 h-4" />
              </button>

              {mode === 'signin' && (
                <div className="flex items-center justify-between text-xs">
                  <button type="button" onClick={() => setForgotMode(true)} className="text-brand-600 font-medium hover:underline">
                    Forgot password?
                  </button>
                  <Link to="/admin/login" className="text-slate-500 hover:text-slate-800">
                    Admin sign in
                  </Link>
                </div>
              )}
            </form>
          ) : (
            <div className="space-y-4">
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
                <strong>Sandbox SMS Mode:</strong> Real SMS gateway is not connected. OTP is hashed in SQLite and returned in dev mode for testing.
              </div>
              {!otpSent ? (
                <form onSubmit={handleRequestOtp} className="space-y-4">
                  <input required value={mobile} onChange={(e) => setMobile(e.target.value)}
                    placeholder="Enter 10-digit registered mobile" className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm" />
                  <button type="submit" disabled={loading} className="w-full py-3 rounded-xl bg-brand-600 text-white text-sm font-bold hover:bg-brand-700">
                    {loading ? 'Sending OTP…' : 'Request OTP'}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleVerifyOtp} className="space-y-4">
                  {sandboxOtp && (
                    <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
                      Sandbox OTP generated: <strong className="text-base tracking-widest ml-1">{sandboxOtp}</strong>
                    </div>
                  )}
                  <input required maxLength={6} value={otp} onChange={(e) => setOtp(e.target.value)}
                    placeholder="Enter 6-digit OTP" className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm tracking-widest text-center font-bold" />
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
