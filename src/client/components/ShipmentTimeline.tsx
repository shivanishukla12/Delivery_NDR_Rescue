import React, { useEffect, useState } from 'react';
import {
  Calendar,
  Check,
  Copy,
  KeyRound,
  MapPin,
  Package,
  PhoneOutgoing,
  Search,
  StickyNote,
} from 'lucide-react';
import { api } from '../api';
import type { Conversation, TimelineEvent, VoiceCallRecord } from '../types';

const EVENT_LABELS: Record<string, string> = {
  ndr_ingested: 'Parcel flagged',
  outbound_sent: 'First message sent',
  conversation_started: 'First message sent',
  customer_replied: 'Customer replied',
  agent_replied: 'Auto-reply sent',
  confirmation_requested: 'Asked to confirm',
  pincode_checked: 'Pincode checked',
  pincode_rejected: 'Pincode flagged',
  pincode_verified: 'Pincode verified',
  tms_write_synced: 'Updated in TMS',
  tms_write_failed: 'TMS retry needed',
  reminder_sent: 'Reminder sent',
  escalated_no_reply: 'No reply — sent to desk',
  escalated_human: 'Sent to desk',
  human_takeover_started: 'Desk stepped in',
  human_takeover_released: 'Auto-reply resumed',
  human_ops_replied: 'Desk reply sent',
  opt_out_recorded: 'Opted out (STOP)',
  opt_out_blocked: 'Skipped (opted out)',
  voice_fallback_queued: 'Call queued',
  closed_polite: 'Closed politely',
  policy_no_promise: 'Promise blocked',
  guardrail_triggered: 'Promise blocked',
};

function humanEventLabel(eventType: string) {
  return EVENT_LABELS[eventType] || eventType.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
}

function relativeTime(iso: string) {
  const diffMin = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (diffMin < 1) return 'now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.round(diffHr / 24)}d ago`;
}

function actorDotColor(actor: string) {
  switch (actor) {
    case 'tms':
      return 'bg-[#1B4D3E]';
    case 'human_ops':
      return 'bg-[#7A5E3E]';
    case 'customer':
      return 'bg-[#B85D3B]';
    default:
      return 'bg-[#8A8275]';
  }
}

function nextEligibleRunDateLabel(): string {
  const istMs = Date.now() + 5.5 * 3600_000;
  const d = new Date(istMs);
  d.setUTCDate(d.getUTCDate() + 1);
  if (d.getUTCDay() === 0) {
    // Skip Sunday
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return d.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

export const ShipmentTimeline: React.FC<{
  conversation: Conversation | null;
  timeline: TimelineEvent[];
  voiceCalls: VoiceCallRecord[];
}> = ({ conversation, timeline, voiceCalls }) => {
  const [copiedKey, setCopiedKey] = useState(false);
  const [note, setNote] = useState('');
  const [noteSaved, setNoteSaved] = useState(false);
  const [pinOpen, setPinOpen] = useState(false);
  const [pinQuery, setPinQuery] = useState('');
  const [pinChecking, setPinChecking] = useState(false);
  const [pinResult, setPinResult] = useState<{
    pincode: string;
    serviceable: boolean;
    city?: string;
    state?: string;
    hub?: string;
    reason?: string;
  } | null>(null);

  useEffect(() => {
    if (!conversation) {
      setNote('');
      setPinResult(null);
      setPinQuery('');
      return;
    }
    try {
      setNote(localStorage.getItem(`dellivery_note_${conversation.awb}`) || '');
    } catch {
      setNote('');
    }
    setNoteSaved(false);
    setPinResult(null);
    setPinQuery(conversation.ndr_payload.address.pincode || '');
  }, [conversation?.awb]);

  if (!conversation) {
    return (
      <aside className="border-l border-[#E3DDD1] bg-[#F6F3ED] p-4 text-xs text-[#6B655B]">
        Order note and history appear once you select a parcel.
      </aside>
    );
  }

  const saveNote = (val: string) => {
    setNote(val);
    try {
      localStorage.setItem(`dellivery_note_${conversation.awb}`, val);
      setNoteSaved(true);
      setTimeout(() => setNoteSaved(false), 1200);
    } catch {
      // ignore storage errors
    }
  };

  const runPincodeCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = pinQuery.trim();
    if (!cleaned) return;
    setPinChecking(true);
    try {
      const res = await api.checkPincode(cleaned);
      setPinResult(res);
    } catch (err) {
      setPinResult({
        pincode: cleaned,
        serviceable: false,
        reason: err instanceof Error ? err.message : 'Check failed',
      });
    } finally {
      setPinChecking(false);
    }
  };

  const copyKey = async () => {
    if (!conversation.last_idempotency_key) return;
    try {
      await navigator.clipboard.writeText(conversation.last_idempotency_key);
      setCopiedKey(true);
      setTimeout(() => setCopiedKey(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const itemNames = conversation.ndr_payload.items.map((i) => `${i.name} ×${i.qty}`).join(', ');
  const addr = conversation.ndr_payload.address;

  return (
    <aside className="border-l border-[#E3DDD1] bg-[#FCFBF8] flex flex-col h-full overflow-hidden">
      <div className="px-3.5 py-3 border-b border-[#EAE4D9] space-y-2.5 overflow-y-auto max-h-[58%]">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-serif text-[15px] font-medium text-[#22201C]">Order note</h3>
          <span
            title="Next delivery run date (Sundays skipped automatically)"
            className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded bg-[#EBF1ED] text-[#1B4D3E]"
          >
            <Calendar className="w-2.5 h-2.5" /> {nextEligibleRunDateLabel()}
          </span>
        </div>

        <div className="space-y-1.5 text-[11.5px] text-[#4A453D]">
          <div className="flex items-start gap-1.5">
            <Package className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[#1B4D3E]" />
            <div className="min-w-0">
              <div className="font-medium text-[#22201C] truncate">{itemNames || 'Order parcel'}</div>
              <div className="text-[10.5px] text-[#7D7569]">
                {conversation.ndr_payload.courier_remark} · {conversation.ndr_payload.payment_mode}
              </div>
            </div>
          </div>

          <div className="flex items-start gap-1.5">
            <MapPin className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[#1B4D3E]" />
            <div className="min-w-0">
              <div className="font-medium text-[#22201C]">
                {addr.city} — <span className="font-mono text-[11px]">{addr.pincode}</span>
              </div>
              <div className="text-[10.5px] text-[#6B655B] break-words">
                {addr.line1}
                {addr.landmark ? `, Landmark: ${addr.landmark}` : ''}
              </div>
            </div>
          </div>

          {conversation.last_idempotency_key && (
            <div className="flex items-start gap-1.5 bg-[#F6F3ED] border border-[#E6DFD3] rounded px-2 py-1">
              <KeyRound className="w-3 h-3 mt-0.5 shrink-0 text-[#1B4D3E]" />
              <span className="font-mono text-[9px] break-all text-[#3A352D] flex-1">
                {conversation.last_idempotency_key}
              </span>
              <button
                type="button"
                onClick={() => void copyKey()}
                title="Copy sync key"
                className="text-[#6B655B] hover:text-[#1B4D3E] shrink-0 cursor-pointer"
              >
                {copiedKey ? <Check className="w-3 h-3 text-[#1B4D3E]" /> : <Copy className="w-3 h-3" />}
              </button>
            </div>
          )}

          {/* Internal handoff note (localStorage only, never sent to customer) */}
          <div className="pt-1 space-y-1">
            <div className="flex items-center justify-between text-[10.5px] text-[#6B655B]">
              <span className="inline-flex items-center gap-1 font-medium">
                <StickyNote className="w-3 h-3 text-[#7A5E3E]" /> Internal handoff note
              </span>
              <span className="text-[9.5px] text-[#8A8275]">{noteSaved ? 'Saved locally' : 'Private · desk only'}</span>
            </div>
            <textarea
              value={note}
              onChange={(e) => saveNote(e.target.value)}
              rows={2}
              placeholder="Leave a shift note for this AWB (never sent to customer)…"
              className="w-full text-[11px] px-2 py-1.5 rounded border border-[#E3DACB] bg-[#FAF6EE] text-[#3A3125] placeholder:text-[#9A8F7D] focus:outline-none focus:border-[#7A5E3E] resize-none"
            />
          </div>

          {/* Inline pincode checker */}
          <div className="pt-0.5">
            <button
              type="button"
              onClick={() => setPinOpen((o) => !o)}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1B4D3E] hover:underline cursor-pointer"
            >
              <Search className="w-3 h-3" /> {pinOpen ? 'Hide pincode check' : 'Check a pincode'}
            </button>
            {pinOpen && (
              <form onSubmit={runPincodeCheck} className="mt-1.5 space-y-1.5">
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={pinQuery}
                    onChange={(e) => setPinQuery(e.target.value)}
                    placeholder="e.g. 752054 or 411021"
                    className="flex-1 min-w-0 font-mono text-[11px] px-2 py-1 rounded border border-[#D8D1C4] bg-[#F6F3ED] text-[#22201C] focus:outline-none focus:border-[#1B4D3E]"
                  />
                  <button
                    type="submit"
                    disabled={pinChecking}
                    className="text-[10.5px] font-medium px-2.5 py-1 rounded bg-[#1B4D3E] text-[#FCFBF8] hover:bg-[#143A2E] disabled:opacity-50 cursor-pointer"
                  >
                    {pinChecking ? '…' : 'Check'}
                  </button>
                </div>
                {pinResult && (
                  <div
                    className={`text-[10.5px] px-2 py-1.5 rounded border ${
                      pinResult.serviceable
                        ? 'bg-[#EBF1ED] border-[#CDE0D5] text-[#1B4D3E]'
                        : 'bg-[#F8ECE7] border-[#E7C9BC] text-[#9E3F27]'
                    }`}
                  >
                    {pinResult.serviceable ? (
                      <>
                        <span className="font-mono font-medium">{pinResult.pincode}</span> serviceable —{' '}
                        {pinResult.city}
                        {pinResult.hub ? ` (${pinResult.hub})` : ''}
                      </>
                    ) : (
                      <>
                        <span className="font-mono font-medium">{pinResult.pincode}</span> rejected —{' '}
                        {pinResult.reason || 'not serviceable'}
                      </>
                    )}
                  </div>
                )}
              </form>
            )}
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3 bg-[#F6F3ED]/60">
        <div className="flex items-center justify-between">
          <h4 className="font-serif text-[13.5px] font-medium text-[#22201C]">What happened</h4>
          <span className="font-mono text-[9.5px] text-[#837B6F]">
            {conversation.whatsapp_messages_sent} msgs · {conversation.llm_calls} model calls
          </span>
        </div>

        {voiceCalls.length > 0 && (
          <div className="rounded border border-[#D3E2DA] bg-[#EBF1ED] p-2.5 space-y-1">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#1B4D3E]">
              <PhoneOutgoing className="w-3.5 h-3.5" /> Call queued ({voiceCalls.length})
            </div>
            <p className="text-[10.5px] text-[#2F443C] leading-snug">{voiceCalls[0].script_text}</p>
            <div className="text-[9.5px] font-mono text-[#5B6B62]">
              {voiceCalls[0].provider} · {voiceCalls[0].script_lang} · {voiceCalls[0].status}
            </div>
          </div>
        )}

        <ol className="relative border-l border-[#DDD5C7] ml-1.5 space-y-3">
          {timeline.map((ev) => (
            <li key={ev.id} className="ml-3.5">
              <span
                className={`absolute -left-[4.5px] mt-1.5 w-2 h-2 rounded-full ring-2 ring-[#F6F3ED] ${actorDotColor(
                  ev.actor,
                )}`}
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[#2B2822]" title={ev.event_type}>
                  {humanEventLabel(ev.event_type)}
                </span>
                <span
                  className="text-[9.5px] text-[#8A8275] shrink-0"
                  title={new Date(ev.created_at).toLocaleString('en-IN')}
                >
                  {relativeTime(ev.created_at)}
                </span>
              </div>
              <p className="text-[11px] text-[#5C564C] mt-0.5 leading-snug">{ev.summary}</p>
            </li>
          ))}
        </ol>
      </div>
    </aside>
  );
};
