import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { QrCode, X, Search } from 'lucide-react';

export default function QrModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [tokenInput, setTokenInput] = useState('');
  const [error, setError] = useState('');
  const navigate = useNavigate();

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = tokenInput.trim();
    if (!raw) {
      setError('Enter a RentPlus QR token or full /p/... URL');
      return;
    }
    const match = raw.match(/\/p\/([A-Za-z0-9_-]+)/);
    const token = match ? match[1] : raw;
    setError('');
    setTokenInput('');
    onClose();
    navigate(`/p/${token}`);
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl max-w-md w-full shadow-elevated border border-slate-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <QrCode className="w-5 h-5 text-brand-600" />
            <h3 className="font-bold text-slate-900">Verify Property QR Code</h3>
          </div>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-slate-100">
            <X className="w-4 h-4 text-slate-500" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <p className="text-sm text-slate-600 leading-relaxed">
            Every published RentPlus listing carries a unique QR code. Point your phone camera at a physical property poster, or paste the QR link / token below to inspect its <strong>live trust score and availability</strong>.
          </p>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">QR URL or Public Token</label>
            <input
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder="e.g. http://localhost:5173/p/Ab12Cd34Ef56 or token"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
            {error && <p className="text-xs text-red-600 mt-1">{error}</p>}
          </div>
          <button
            type="submit"
            className="w-full py-2.5 rounded-xl bg-brand-600 text-white text-sm font-semibold hover:bg-brand-700 flex items-center justify-center gap-2"
          >
            <Search className="w-4 h-4" /> Open Live Verification Page
          </button>
        </form>
      </div>
    </div>
  );
}
