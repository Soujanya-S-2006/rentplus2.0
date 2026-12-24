import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';
import { api, getApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';

export default function VerifyEmailPage() {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const { refreshUser } = useAuth();
  const [state, setState] = useState<'loading' | 'success' | 'error'>('loading');
  const [message, setMessage] = useState('Verifying your email address…');

  useEffect(() => {
    if (!token) {
      setState('error');
      setMessage('Verification token is missing. Open the complete link from your verification email.');
      return;
    }
    api.post('/auth/email/verify', { token })
      .then(() => {
        setState('success');
        setMessage('Your email address has been verified. You may now continue using RentPlus.');
        void refreshUser();
      })
      .catch((err) => {
        setState('error');
        setMessage(getApiError(err, 'Verification link is invalid or has expired.'));
      });
  }, [token, refreshUser]);

  return (
    <div className="min-h-[70vh] flex items-center justify-center px-4">
      <div className="max-w-md w-full bg-white rounded-3xl border border-slate-200 shadow-elevated p-8 text-center space-y-4">
        {state === 'loading' ? (
          <Loader2 className="w-10 h-10 text-brand-600 animate-spin mx-auto" />
        ) : state === 'success' ? (
          <CheckCircle2 className="w-12 h-12 text-emerald-600 mx-auto" />
        ) : (
          <AlertCircle className="w-12 h-12 text-red-600 mx-auto" />
        )}
        <h1 className="text-xl font-extrabold text-slate-900">
          {state === 'success' ? 'Email Verified' : state === 'error' ? 'Verification Failed' : 'Verifying…'}
        </h1>
        <p className="text-sm text-slate-600">{message}</p>
        <Link to="/auth" className="inline-block px-5 py-2.5 rounded-xl bg-brand-600 text-white text-sm font-bold hover:bg-brand-700">
          Go to Sign In
        </Link>
      </div>
    </div>
  );
}
