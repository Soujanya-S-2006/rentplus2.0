import React, { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { ShieldCheck, AlertTriangle, MapPin, ExternalLink, QrCode, Star, ArrowRight } from 'lucide-react';
import { api, getApiError } from '../api/client';
import { formatINR, getTrustColor } from '../types';

export default function QrPublicPage() {
  const { publicToken } = useParams<{ publicToken: string }>();
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!publicToken) return;
    api.get(`/p/${publicToken}`)
      .then((res) => setData(res.data.data))
      .catch((err) => setError(getApiError(err, 'Invalid QR Code')))
      .finally(() => setLoading(false));
  }, [publicToken]);

  if (loading) return <div className="max-w-lg mx-auto py-20 px-4 text-center text-slate-500">Checking live verification status…</div>;
  if (error || !data) {
    return (
      <div className="max-w-md mx-auto py-20 px-4 text-center">
        <AlertTriangle className="w-12 h-12 text-amber-500 mx-auto mb-3" />
        <h1 className="text-xl font-bold text-slate-900">QR Code Inactive</h1>
        <p className="text-sm text-slate-600 mt-1">{error || 'This listing is no longer available.'}</p>
        <Link to="/search" className="inline-block mt-6 px-5 py-2.5 rounded-xl bg-brand-600 text-white text-sm font-semibold">
          Browse Verified Listings
        </Link>
      </div>
    );
  }

  const trustStyle = getTrustColor(data.trust_score || 0);

  return (
    <div className="max-w-lg mx-auto px-4 py-10">
      <div className="bg-white rounded-3xl border border-slate-200 shadow-elevated overflow-hidden">
        <div className="px-5 py-3 bg-slate-900 text-white flex items-center justify-between text-xs font-semibold">
          <span className="inline-flex items-center gap-1.5"><QrCode className="w-4 h-4 text-blue-400" /> RentPlus Live QR Check</span>
          <span>Scans: {data.scan_count}</span>
        </div>
        {data.cover_url && <img src={data.cover_url} alt={data.title} className="w-full h-56 object-cover" />}
        <div className="p-6 space-y-4">
          {data.available ? (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center gap-2">
              <ShieldCheck className="w-4 h-4" /> LIVE & AVAILABLE — Verified Direct Owner Listing
            </div>
          ) : (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-bold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4" /> NO LONGER AVAILABLE (Status: {data.status})
            </div>
          )}

          <div>
            <h1 className="text-xl font-extrabold text-slate-900">{data.title}</h1>
            <p className="text-sm font-bold text-brand-700 mt-1">{formatINR(data.rent)}/mo · Deposit {formatINR(data.deposit)}</p>
          </div>

          <div className="flex items-center justify-between p-3.5 rounded-2xl bg-slate-50 border border-slate-100">
            <div>
              <p className="text-xs text-slate-500">Trust Score</p>
              <p className={`text-2xl font-extrabold ${trustStyle.text}`}>{data.trust_score}/100</p>
            </div>
            <div className="text-right">
              <p className="text-xs text-slate-500">Rating</p>
              <p className="text-lg font-bold text-slate-900 inline-flex items-center gap-1">
                <Star className="w-4 h-4 fill-amber-400 text-amber-400" /> {Number(data.avg_rating || 0).toFixed(1)}
              </p>
            </div>
          </div>

          <a
            href={data.google_maps_url}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full py-2.5 rounded-xl border border-brand-200 bg-brand-50 text-brand-700 text-sm font-bold flex items-center justify-center gap-2"
          >
            <MapPin className="w-4 h-4" /> Open Location in Google Maps <ExternalLink className="w-3.5 h-3.5" />
          </a>

          {data.available && (
            <Link
              to={`/properties/${data.id}`}
              className="w-full py-3 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-bold flex items-center justify-center gap-2"
            >
              View Full Listing, Tour & Chat <ArrowRight className="w-4 h-4" />
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
