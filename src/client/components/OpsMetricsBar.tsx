import React from 'react';
import type { OpsMetrics } from '../types';

export const OpsMetricsBar: React.FC<{ metrics: OpsMetrics | null }> = ({ metrics }) => {
  if (!metrics) return null;

  const rescuedBarPct = Math.min(100, Math.max(0, metrics.rescued_pct));
  const costBarPct = Math.min(100, Math.max(0, (metrics.cost_per_rescued_inr / 10) * 100));
  const overCap = metrics.cost_per_rescued_inr > 10;

  const cards: Array<{
    label: string;
    value: string;
    sub: string;
    accent: string;
    barPct?: number;
    barCls?: string;
  }> = [
    {
      label: 'Contacted',
      value: `${metrics.contacted}`,
      sub: `${metrics.attempt2_share_pct}% on 2nd try`,
      accent: 'text-[#22201C]',
    },
    {
      label: 'Resolved',
      value: `${metrics.resolved}`,
      sub: `${metrics.awaiting_reply} waiting · ${metrics.escalated_human} with desk`,
      accent: 'text-[#22201C]',
    },
    {
      label: 'Rescued %',
      value: `${metrics.rescued_pct}%`,
      sub: `${metrics.rescued} saved · ${metrics.rto_confirmed} returned`,
      accent: metrics.rescued_pct >= 70 ? 'text-[#1B4D3E]' : 'text-[#B85D3B]',
      barPct: rescuedBarPct,
      barCls: metrics.rescued_pct >= 70 ? 'bg-[#1B4D3E]' : 'bg-[#B85D3B]',
    },
    {
      label: 'RTO avoided',
      value: `₹${metrics.estimated_rto_saved_inr.toLocaleString('en-IN')}`,
      sub: '₹175 freight saved / parcel',
      accent: 'text-[#1B4D3E]',
    },
    {
      label: 'Median resolve',
      value: metrics.median_resolve_minutes !== null ? `${metrics.median_resolve_minutes}m` : '—',
      sub: 'target under 2 hours',
      accent: 'text-[#22201C]',
    },
    {
      label: 'Cost / rescue',
      value: `₹${metrics.cost_per_rescued_inr.toFixed(2)}`,
      sub: '₹10.00 ceiling',
      accent: overCap ? 'text-[#B85D3B]' : 'text-[#1B4D3E]',
      barPct: costBarPct,
      barCls: overCap ? 'bg-[#B85D3B]' : 'bg-[#1B4D3E]/70',
    },
  ];

  return (
    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 border-b border-[#E3DDD1] bg-[#FCFBF8] divide-y lg:divide-y-0 lg:divide-x divide-[#EAE4D9]">
      {cards.map((c) => (
        <div key={c.label} className="px-4 py-2.5 flex flex-col justify-between min-w-0">
          <span className="text-[11px] font-medium text-[#6B655B]">{c.label}</span>
          <div className={`font-serif text-[21px] leading-tight font-medium tracking-tight mt-0.5 ${c.accent}`}>
            {c.value}
          </div>
          {c.barPct !== undefined ? (
            <div className="mt-1.5 space-y-1">
              <div className="h-[3px] w-full rounded-full bg-[#E8E2D7] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${c.barCls}`}
                  style={{ width: `${c.barPct}%` }}
                />
              </div>
              <div className="text-[10px] text-[#837B6F] truncate">{c.sub}</div>
            </div>
          ) : (
            <div className="text-[10px] text-[#837B6F] truncate mt-1">{c.sub}</div>
          )}
        </div>
      ))}
    </div>
  );
};
