import React from 'react';

const STYLES: Record<string, string> = {
  VERIFIED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  APPROVED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  PENDING: 'bg-amber-50 text-amber-700 border-amber-200',
  PENDING_VERIFICATION: 'bg-amber-50 text-amber-700 border-amber-200',
  UNDER_REVIEW: 'bg-blue-50 text-blue-700 border-blue-200',
  REJECTED: 'bg-red-50 text-red-700 border-red-200',
  RESUBMISSION_REQUIRED: 'bg-orange-50 text-orange-700 border-orange-200',
  SUSPENDED: 'bg-red-50 text-red-700 border-red-200',
  NOT_SUBMITTED: 'bg-slate-100 text-slate-600 border-slate-200',
  DRAFT: 'bg-slate-100 text-slate-600 border-slate-200',
  RENTED: 'bg-purple-50 text-purple-700 border-purple-200',
  UNPUBLISHED: 'bg-slate-100 text-slate-600 border-slate-200',
};

const LABELS: Record<string, string> = {
  NOT_SUBMITTED: 'Not Submitted',
  PENDING: 'Pending Review',
  PENDING_VERIFICATION: 'Pending Admin Verification',
  UNDER_REVIEW: 'Under Admin Review',
  RESUBMISSION_REQUIRED: 'Resubmission Required',
};

export default function StatusBadge({ status, className = '' }: { status?: string | null; className?: string }) {
  const key = (status || 'NOT_SUBMITTED').toUpperCase();
  return (
    <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold border ${STYLES[key] || STYLES.NOT_SUBMITTED} ${className}`}>
      {LABELS[key] || key.replace(/_/g, ' ')}
    </span>
  );
}
