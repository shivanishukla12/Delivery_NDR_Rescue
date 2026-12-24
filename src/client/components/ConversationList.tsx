import React from 'react';
import { BellRing, RotateCcw, Search } from 'lucide-react';
import type { Conversation } from '../types';

const STATUS_META: Record<string, { label: string; cls: string }> = {
  active: { label: 'Open', cls: 'bg-[#ECEAE3] text-[#4A453D]' },
  awaiting_confirmation: { label: 'Confirming', cls: 'bg-[#F4EFE6] text-[#7A5E3E]' },
  reminder_sent: { label: 'Reminded', cls: 'bg-[#F8ECE7] text-[#B85D3B]' },
  resolved_rescued: { label: 'Saved', cls: 'bg-[#EBF1ED] text-[#1B4D3E]' },
  resolved_rto: { label: 'Returned', cls: 'bg-[#F6E9E6] text-[#9E3F27]' },
  escalated_human: { label: 'With desk', cls: 'bg-[#F4EFE6] text-[#7A5E3E]' },
  opted_out: { label: 'STOP', cls: 'bg-[#E7E3DA] text-[#5C574E]' },
  closed_polite: { label: 'Closed', cls: 'bg-[#ECE9E2] text-[#5C574E]' },
};

const LANG_LABEL: Record<string, string> = {
  en: 'EN',
  hinglish: 'HG',
  hi: 'हिं',
  ta: 'தமிழ்',
};

const REASON_SHORT: Record<string, string> = {
  CUSTOMER_NOT_REACHABLE: 'No answer',
  ADDRESS_ISSUE: 'Address issue',
  FUTURE_DELIVERY_REQUESTED: 'Later date',
  CUSTOMER_REFUSED: 'Refused / not ordered',
  COD_NOT_READY: 'Cash not ready',
};

const AVATAR_TONES = [
  'bg-[#EBF1ED] text-[#1B4D3E]',
  'bg-[#F4EFE6] text-[#7A5E3E]',
  'bg-[#F8ECE7] text-[#B85D3B]',
  'bg-[#ECEAE3] text-[#4D473E]',
  'bg-[#E8ECEB] text-[#355249]',
];

function getInitials(name: string) {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || '?';
}

function avatarTone(seed: string) {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  return AVATAR_TONES[Math.abs(hash) % AVATAR_TONES.length];
}

function relativeTime(iso: string) {
  const diffMin = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (diffMin < 1) return 'now';
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  return `${Math.round(diffHr / 24)}d`;
}

function maskPhone(p: string) {
  return p.length >= 4 ? `••••${p.slice(-4)}` : p;
}

interface Props {
  conversations: Conversation[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  filters: { status: string; reason: string; language: string; brand: string; search: string };
  onFilterChange: (patch: Partial<Props['filters']>) => void;
  onResetFilters: () => void;
  onRunReminders: () => Promise<void>;
  brands: string[];
  focusAttempt2: boolean;
  onToggleFocusAttempt2: (checked: boolean) => void;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
}

export const ConversationList: React.FC<Props> = ({
  conversations,
  selectedId,
  onSelect,
  filters,
  onFilterChange,
  onResetFilters,
  onRunReminders,
  brands,
  focusAttempt2,
  onToggleFocusAttempt2,
  searchInputRef,
}) => {
  const [sweeping, setSweeping] = React.useState(false);

  const urgentCount = conversations.filter((c) => c.attempt_no >= 2).length;
  const visibleConversations = focusAttempt2 ? conversations.filter((c) => c.attempt_no >= 2) : conversations;

  const activeFilterCount =
    (filters.status !== 'all' ? 1 : 0) +
    (filters.reason !== 'all' ? 1 : 0) +
    (filters.language !== 'all' ? 1 : 0) +
    (filters.brand !== 'all' ? 1 : 0) +
    (filters.search.trim() ? 1 : 0) +
    (focusAttempt2 ? 1 : 0);

  const handleSweep = async () => {
    setSweeping(true);
    try {
      await onRunReminders();
    } finally {
      setSweeping(false);
    }
  };

  return (
    <aside className="flex flex-col border-r border-[#E3DDD1] bg-[#FCFBF8] h-full overflow-hidden">
      <div className="p-3 border-b border-[#EAE4D9] space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span className="font-serif text-[15px] font-medium text-[#22201C]">Today’s queue</span>
            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#EFEAE1] text-[#5C564C]">
              {visibleConversations.length}
            </span>
          </div>
          <div className="flex items-center gap-1">
            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  onToggleFocusAttempt2(false);
                  onResetFilters();
                }}
                title="Clear filters"
                className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded text-[#1B4D3E] hover:bg-[#EBF1ED] cursor-pointer"
              >
                <RotateCcw className="w-2.5 h-2.5" /> Reset
              </button>
            )}
            <button
              type="button"
              onClick={handleSweep}
              disabled={sweeping}
              title="Send one gentle reminder to quiet threads"
              className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded border border-[#D8D1C4] bg-[#F6F3ED] hover:bg-[#ECE6DA] text-[#3A352D] disabled:opacity-50 cursor-pointer"
            >
              <BellRing className="w-2.5 h-2.5 text-[#1B4D3E]" /> {sweeping ? 'Checking…' : 'Sweep'}
            </button>
          </div>
        </div>

        <label className="flex items-center justify-between gap-2 px-2 py-1.5 rounded border border-[#E6DFD3] bg-[#F6F3ED] cursor-pointer select-none">
          <span className="flex items-center gap-1.5 text-[11px] font-medium text-[#3A352D]">
            <input
              type="checkbox"
              checked={focusAttempt2}
              onChange={(e) => onToggleFocusAttempt2(e.target.checked)}
              className="accent-[#B85D3B] cursor-pointer"
            />
            Focus on 2nd-try parcels
          </span>
          <span className="font-mono text-[10px] font-medium text-[#B85D3B]">{urgentCount}</span>
        </label>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#8A8275] absolute left-2.5 top-2" />
          <input
            ref={searchInputRef}
            type="text"
            value={filters.search}
            onChange={(e) => onFilterChange({ search: e.target.value })}
            placeholder="Search AWB, brand, city…"
            className="w-full pl-8 pr-7 py-1.5 text-xs rounded border border-[#D8D1C4] bg-[#F6F3ED] text-[#22201C] placeholder:text-[#8A8275] focus:outline-none focus:border-[#1B4D3E] focus:bg-[#FCFBF8]"
          />
          <kbd className="absolute right-2 top-1.5 font-mono text-[9px] px-1 py-0.5 rounded border border-[#D8D1C4] bg-[#FCFBF8] text-[#8A8275]">
            /
          </kbd>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <select
            value={filters.status}
            onChange={(e) => onFilterChange({ status: e.target.value })}
            className="text-[11px] px-2 py-1 rounded border border-[#D8D1C4] bg-[#FCFBF8] text-[#3A352D]"
          >
            <option value="all">All statuses</option>
            <option value="resolved_rescued">Saved</option>
            <option value="escalated_human">With desk</option>
            <option value="awaiting_confirmation">Confirming</option>
            <option value="reminder_sent">Reminded</option>
            <option value="active">Open</option>
            <option value="resolved_rto">Returned</option>
            <option value="opted_out">STOP</option>
            <option value="closed_polite">Closed</option>
          </select>
          <select
            value={filters.reason}
            onChange={(e) => onFilterChange({ reason: e.target.value })}
            className="text-[11px] px-2 py-1 rounded border border-[#D8D1C4] bg-[#FCFBF8] text-[#3A352D]"
          >
            <option value="all">All reasons</option>
            <option value="CUSTOMER_NOT_REACHABLE">No answer</option>
            <option value="ADDRESS_ISSUE">Address issue</option>
            <option value="COD_NOT_READY">Cash not ready</option>
            <option value="FUTURE_DELIVERY_REQUESTED">Later date</option>
            <option value="CUSTOMER_REFUSED">Refused</option>
          </select>
          <select
            value={filters.language}
            onChange={(e) => onFilterChange({ language: e.target.value })}
            className="text-[11px] px-2 py-1 rounded border border-[#D8D1C4] bg-[#FCFBF8] text-[#3A352D]"
          >
            <option value="all">All languages</option>
            <option value="en">English</option>
            <option value="hinglish">Hinglish</option>
            <option value="hi">Hindi (हिंदी)</option>
            <option value="ta">Tamil (தமிழ்)</option>
          </select>
          <select
            value={filters.brand}
            onChange={(e) => onFilterChange({ brand: e.target.value })}
            className="text-[11px] px-2 py-1 rounded border border-[#D8D1C4] bg-[#FCFBF8] text-[#3A352D]"
          >
            <option value="all">All brands</option>
            {brands.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-[#EFEAE0]">
        {visibleConversations.length === 0 ? (
          <div className="p-6 text-center space-y-2">
            <p className="text-xs text-[#6B655B]">No parcels match those filters.</p>
            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  onToggleFocusAttempt2(false);
                  onResetFilters();
                }}
                className="text-[11px] font-medium px-2.5 py-1 rounded border border-[#D8D1C4] bg-[#F6F3ED] hover:bg-[#ECE6DA] text-[#1B4D3E] cursor-pointer"
              >
                Show entire queue
              </button>
            )}
          </div>
        ) : (
          visibleConversations.map((c) => {
            const st = STATUS_META[c.status] || { label: c.status, cls: 'bg-[#ECEAE3] text-[#4A453D]' };
            const isSelected = c.id === selectedId;
            return (
              <button
                key={c.id}
                onClick={() => onSelect(c.id)}
                className={`w-full text-left px-3 py-2.5 transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-[#EBF1ED]/70 border-l-[3px] border-l-[#1B4D3E]'
                    : 'hover:bg-[#F6F3ED] border-l-[3px] border-l-transparent'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <div
                    className={`w-7 h-7 rounded-full shrink-0 flex items-center justify-center text-[10px] font-semibold mt-0.5 ${avatarTone(
                      c.ndr_payload.customer.name,
                    )}`}
                    title={c.ndr_payload.customer.name}
                  >
                    {getInitials(c.ndr_payload.customer.name)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-medium text-[#22201C] truncate">{c.awb}</span>
                      <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded shrink-0 ${st.cls}`}>
                        {st.label}
                      </span>
                    </div>
                    <div className="flex items-center justify-between mt-0.5 gap-1">
                      <span className="text-xs font-semibold text-[#332F29] truncate">{c.brand}</span>
                      <span className="text-[11px] text-[#6B655B] shrink-0">₹{c.ndr_payload.cod_amount}</span>
                    </div>
                    <div className="flex items-center justify-between mt-1 gap-1">
                      <span className="text-[11px] text-[#6B655B] truncate">
                        {REASON_SHORT[c.reason_code] || c.reason_code}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        {c.attempt_no >= 2 && (
                          <span
                            title="2nd attempt — next miss triggers return"
                            className="font-mono text-[9px] font-medium px-1 py-0.5 rounded bg-[#F8ECE7] text-[#B85D3B]"
                          >
                            2nd try
                          </span>
                        )}
                        <span className="font-mono text-[9px] px-1 py-0.5 rounded bg-[#EFEAE1] text-[#5C564C]">
                          {LANG_LABEL[c.language] || c.language}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center justify-between mt-1 text-[10px] text-[#837B6F]">
                      <span className="truncate">
                        {c.ndr_payload.address.city} · {maskPhone(c.ndr_payload.customer.phone)}
                      </span>
                      <span className="shrink-0 flex items-center gap-1.5">
                        {c.takeover_active && <span className="text-[#7A5E3E] font-medium">Desk</span>}
                        <span>{relativeTime(c.updated_at)}</span>
                      </span>
                    </div>
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
};
