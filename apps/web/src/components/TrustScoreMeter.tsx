import React, { useState } from 'react';
import { ShieldCheck, AlertTriangle, XCircle, ChevronDown, ChevronUp, Info } from 'lucide-react';
import { TrustFactor, getTrustColor } from '../types';

interface Props {
  score: number;
  explanation?: string;
  factors: TrustFactor[];
  defaultExpanded?: boolean;
}

export default function TrustScoreMeter({ score, explanation, factors, defaultExpanded = true }: Props) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const style = getTrustColor(score);

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-card">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-base font-bold text-slate-900">Transparent Trust Score</h3>
            <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${style.bg} ${style.text}`}>
              {style.label}
            </span>
          </div>
          {explanation && <p className="text-xs text-slate-600 mt-1 leading-relaxed">{explanation}</p>}
        </div>
        <div className="text-right shrink-0">
          <span className={`text-3xl font-extrabold ${style.text}`}>{score}</span>
          <span className="text-sm font-semibold text-slate-400">/100</span>
        </div>
      </div>

      {/* Main progress bar */}
      <div className="mt-4 h-3 w-full bg-slate-100 rounded-full overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-500 ${style.bar}`}
          style={{ width: `${Math.max(4, Math.min(100, score))}%` }}
        />
      </div>

      <button
        onClick={() => setExpanded((v) => !v)}
        className="mt-4 flex items-center justify-between w-full text-xs font-semibold text-brand-700 hover:text-brand-800"
      >
        <span className="inline-flex items-center gap-1.5">
          <Info className="w-3.5 h-3.5" />
          {expanded ? 'Hide factor breakdown' : 'Explain how this score is calculated'}
        </span>
        {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
      </button>

      {expanded && factors.length > 0 && (
        <div className="mt-3 space-y-2.5 pt-3 border-t border-slate-100">
          {factors.map((f) => (
            <div key={f.key} className="flex items-start gap-2.5">
              {f.status === 'good' && <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />}
              {f.status === 'warn' && <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />}
              {f.status === 'bad' && <XCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />}
              {f.status === 'neutral' && <Info className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />}
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
                  <span>{f.label}</span>
                  <span className="tabular-nums text-slate-600">{f.points}/{f.weight} pts</span>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">{f.explanation}</p>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
