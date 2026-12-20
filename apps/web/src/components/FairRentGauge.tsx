import React from 'react';
import { TrendingDown, Scale, TrendingUp } from 'lucide-react';
import { formatINR } from '../types';

interface Props {
  askingRent: number;
  predictedRent: number;
  rangeLow: number;
  rangeHigh: number;
  label: 'below_market' | 'fair' | 'above_market';
  modelVersion?: string;
}

export default function FairRentGauge({ askingRent, predictedRent, rangeLow, rangeHigh, label, modelVersion }: Props) {
  const minVal = Math.min(rangeLow, askingRent) * 0.88;
  const maxVal = Math.max(rangeHigh, askingRent) * 1.12;
  const pct = (v: number) => Math.max(0, Math.min(100, ((v - minVal) / (maxVal - minVal || 1)) * 100));

  const badge =
    label === 'below_market'
      ? { text: 'Below Market · Great Value', cls: 'bg-emerald-50 text-emerald-700', Icon: TrendingDown }
      : label === 'above_market'
        ? { text: 'Above Market Average', cls: 'bg-amber-50 text-amber-700', Icon: TrendingUp }
        : { text: 'Fairly Priced', cls: 'bg-blue-50 text-blue-700', Icon: Scale };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-card">
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <div>
          <h3 className="text-base font-bold text-slate-900">AI Fair-Rent Comparison</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Estimated from curated pilot Bengaluru dataset {modelVersion ? `(${modelVersion})` : ''}
          </p>
        </div>
        <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold ${badge.cls}`}>
          <badge.Icon className="w-3.5 h-3.5" /> {badge.text}
        </span>
      </div>

      <div className="grid grid-cols-3 gap-3 mt-4 text-center">
        <div className="p-2.5 rounded-xl bg-slate-50">
          <p className="text-[11px] text-slate-500">Fair Range Low</p>
          <p className="text-sm font-bold text-slate-800">{formatINR(rangeLow)}</p>
        </div>
        <div className="p-2.5 rounded-xl bg-brand-50 ring-1 ring-brand-200">
          <p className="text-[11px] text-brand-700 font-medium">Asking Rent</p>
          <p className="text-sm font-extrabold text-brand-700">{formatINR(askingRent)}</p>
        </div>
        <div className="p-2.5 rounded-xl bg-slate-50">
          <p className="text-[11px] text-slate-500">Fair Range High</p>
          <p className="text-sm font-bold text-slate-800">{formatINR(rangeHigh)}</p>
        </div>
      </div>

      <div className="mt-5 relative h-3 rounded-full bg-slate-100">
        {/* Fair range band */}
        <div
          className="absolute top-0 h-3 rounded-full bg-emerald-200"
          style={{ left: `${pct(rangeLow)}%`, width: `${Math.max(4, pct(rangeHigh) - pct(rangeLow))}%` }}
        />
        {/* Predicted tick */}
        <div
          className="absolute -top-1 w-1 h-5 bg-emerald-700 rounded-full"
          style={{ left: `${pct(predictedRent)}%` }}
          title={`Predicted Fair Rent: ${formatINR(predictedRent)}`}
        />
        {/* Asking marker */}
        <div
          className="absolute -top-1.5 w-4 h-6 -ml-2 bg-brand-600 rounded-md shadow ring-2 ring-white"
          style={{ left: `${pct(askingRent)}%` }}
          title={`Asking Rent: ${formatINR(askingRent)}`}
        />
      </div>
      <div className="flex justify-between text-[10px] text-slate-500 mt-2">
        <span>Predicted midpoint: <strong className="text-slate-700">{formatINR(predictedRent)}/mo</strong></span>
        <span className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-brand-600 inline-block" /> Asking</span>
      </div>
    </div>
  );
}
