import React, { useEffect, useRef, useState } from 'react';
import {
  Ban,
  Check,
  CheckCheck,
  Eye,
  EyeOff,
  Headset,
  PhoneCall,
  Send,
  UserCheck,
} from 'lucide-react';
import type { ChatMessage, Conversation } from '../types';

interface Props {
  conversation: Conversation | null;
  messages: ChatMessage[];
  operatorName: string;
  onSendCustomer: (text: string) => Promise<void>;
  onSendOps: (text: string) => Promise<void>;
  onToggleTakeover: (active: boolean) => Promise<void>;
  onTriggerVoice: () => void;
  onCopied?: (msg: string) => void;
}

function fmtTime(iso: string) {
  try {
    return new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function dateDividerLabel(iso: string) {
  const d = new Date(iso);
  const now = new Date();
  const key = (dt: Date) => `${dt.getFullYear()}-${dt.getMonth()}-${dt.getDate()}`;
  if (key(d) === key(now)) return 'Today';
  const yest = new Date(now);
  yest.setDate(now.getDate() - 1);
  if (key(d) === key(yest)) return 'Yesterday';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

function dayKey(iso: string) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function quickChipsFor(conv: Conversation, mode: 'customer' | 'ops'): string[] {
  if (mode === 'ops') {
    return [
      'Hi, this is from Dellivery Gurugram desk — checking in personally so your parcel reaches you smoothly.',
      'I have noted your landmark for our rider. Could you confirm a good 2-hour window tomorrow?',
      'Sorry for the earlier miss! I am prioritizing this parcel on our next dispatch run.',
    ];
  }
  switch (conv.reason_code) {
    case 'ADDRESS_ISSUE':
      return ['Flat 302, Shanti Apartments, SBI ATM ke paas, pincode 41102', 'Sorry, 411021 hai', 'Haan sahi hai', 'STOP'];
    case 'COD_NOT_READY':
      return ['UPI link bhej do', 'kal shaam ko bhej do', '10% discount do', 'STOP'];
    case 'CUSTOMER_REFUSED':
      return ['I did not order this, cancel please', 'kal dopahar ko bhej do', 'Haan sahi hai', 'STOP'];
    default:
      return ['kal shaam ko bhej do', 'Haan sahi hai', '10% discount do', 'STOP'];
  }
}

export const ChatPanel: React.FC<Props> = ({
  conversation,
  messages,
  operatorName,
  onSendCustomer,
  onSendOps,
  onToggleTakeover,
  onTriggerVoice,
  onCopied,
}) => {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [showMasked, setShowMasked] = useState(false);
  const [copiedAwb, setCopiedAwb] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, conversation?.id, sending]);

  if (!conversation) {
    return (
      <section className="flex flex-col items-center justify-center chat-paper text-center px-6 gap-2">
        <div className="w-10 h-10 rounded-full bg-[#FCFBF8] border border-[#DFD8CC] flex items-center justify-center text-[#1B4D3E]">
          <Headset className="w-5 h-5" />
        </div>
        <p className="font-serif text-base text-[#22201C]">Pick a parcel from today’s queue</p>
        <p className="text-xs text-[#6B655B] max-w-xs">
          Review the WhatsApp thread, test a multilingual reply, or step in personally from the desk anytime.
        </p>
      </section>
    );
  }

  const mode = conversation.takeover_active ? 'ops' : 'customer';
  const chips = quickChipsFor(conversation, mode);
  const customerFirst = conversation.ndr_payload.customer.name.trim().split(/\s+/)[0] || 'Customer';
  const customerInitial = customerFirst[0]?.toUpperCase() || 'C';
  const opsInitial = operatorName[0]?.toUpperCase() || 'F';

  const copyAwb = async () => {
    try {
      await navigator.clipboard.writeText(conversation.awb);
      setCopiedAwb(true);
      onCopied?.(`Copied ${conversation.awb}`);
      setTimeout(() => setCopiedAwb(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const sendText = async (text: string) => {
    const clean = text.trim();
    if (!clean || sending) return;
    setSending(true);
    try {
      if (mode === 'ops') {
        await onSendOps(clean);
      } else {
        await onSendCustomer(clean);
      }
      setDraft('');
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await sendText(draft);
  };

  const lastReasonLabel = conversation.reason_code.toLowerCase().replace(/_/g, ' ');

  return (
    <section className="flex flex-col h-full overflow-hidden bg-[#FCFBF8]">
      {/* Chat Header */}
      <header className="px-4 py-2.5 border-b border-[#E3DDD1] bg-[#FCFBF8] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-full bg-[#EBF1ED] text-[#1B4D3E] flex items-center justify-center text-xs font-semibold shrink-0">
            {showMasked ? '•' : customerInitial}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-serif text-[16px] leading-none font-medium text-[#22201C] truncate">
                {showMasked ? `${customerInitial}*** (Masked)` : conversation.ndr_payload.customer.name}
              </h2>
              <button
                type="button"
                onClick={() => void copyAwb()}
                title="Click to copy AWB"
                className="inline-flex items-center gap-1 font-mono text-[11px] px-1.5 py-0.5 rounded bg-[#EFEAE1] hover:bg-[#E5DEC9] text-[#3A352D] transition cursor-pointer"
              >
                {conversation.awb}
                {copiedAwb && <Check className="w-3 h-3 text-[#1B4D3E]" />}
              </button>
              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-[#EBF1ED] text-[#1B4D3E]">
                {conversation.brand}
              </span>
            </div>
            <p className="text-[11px] text-[#6B655B] mt-1 truncate" title={conversation.ndr_payload.courier_remark}>
              {lastReasonLabel} · Try {conversation.attempt_no} · ₹{conversation.ndr_payload.cod_amount}{' '}
              {conversation.ndr_payload.payment_mode} · {conversation.ndr_payload.address.city}
              {conversation.tms_write_status === 'synced' && (
                <span className="ml-2 text-[#1B4D3E] font-medium">· Synced</span>
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowMasked((s) => !s)}
            title="Hide customer name, phone, and address"
            className={`inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded border transition cursor-pointer ${
              showMasked
                ? 'border-[#1B4D3E] bg-[#EBF1ED] text-[#1B4D3E]'
                : 'border-[#D8D1C4] bg-[#FCFBF8] text-[#4A453D] hover:bg-[#F6F3ED]'
            }`}
          >
            {showMasked ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            {showMasked ? 'Masked' : 'Mask PII'}
          </button>

          <button
            type="button"
            onClick={onTriggerVoice}
            disabled={conversation.opt_out}
            className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded border border-[#D8D1C4] bg-[#FCFBF8] text-[#4A453D] hover:bg-[#F6F3ED] disabled:opacity-40 cursor-pointer"
          >
            <PhoneCall className="w-3.5 h-3.5" /> Call
          </button>

          <button
            type="button"
            onClick={() => onToggleTakeover(!conversation.takeover_active)}
            className={`inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-1 rounded transition cursor-pointer ${
              conversation.takeover_active
                ? 'bg-[#7A5E3E] text-[#FCFBF8] hover:bg-[#654D32]'
                : 'bg-[#1B4D3E] text-[#FCFBF8] hover:bg-[#143A2E]'
            }`}
          >
            <Headset className="w-3.5 h-3.5" />
            {conversation.takeover_active ? 'Resume auto-reply' : 'Take over'}
          </button>
        </div>
      </header>

      {/* Banners */}
      {conversation.opt_out && (
        <div className="px-4 py-1.5 bg-[#ECE9E2] border-b border-[#DED8CC] text-[11px] text-[#4A453D] flex items-center gap-1.5">
          <Ban className="w-3.5 h-3.5 text-[#6B655B]" />
          {customerFirst} replied STOP and is opted out. No further messages will be sent.
        </div>
      )}
      {conversation.takeover_active && !conversation.opt_out && (
        <div className="px-4 py-1.5 bg-[#F4EFE6] border-b border-[#E3D8C6] text-[11px] text-[#664D31] flex items-center gap-1.5">
          <UserCheck className="w-3.5 h-3.5" />
          Auto-reply paused — {conversation.takeover_agent || operatorName} is replying directly.
        </div>
      )}

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-2.5 chat-paper">
        {messages.map((m, idx) => {
          const isCustomer = m.sender === 'customer';
          const isOps = m.sender === 'human_ops';
          const displayText = showMasked ? m.masked_text : m.text;
          const prev = messages[idx - 1];
          const showDivider = !prev || dayKey(prev.created_at) !== dayKey(m.created_at);

          return (
            <React.Fragment key={m.id}>
              {showDivider && (
                <div className="flex items-center justify-center py-1">
                  <span className="text-[10px] font-medium px-2.5 py-0.5 rounded bg-[#EAE4D9] text-[#6B655B]">
                    {dateDividerLabel(m.created_at)}
                  </span>
                </div>
              )}
              <div className={`flex items-end gap-1.5 ${isCustomer ? 'justify-start' : 'justify-end'}`}>
                {isCustomer && (
                  <div className="w-5 h-5 rounded-full bg-[#FCFBF8] border border-[#DFD8CC] text-[9px] font-semibold text-[#4A453D] flex items-center justify-center shrink-0 mb-0.5">
                    {showMasked ? '•' : customerInitial}
                  </div>
                )}
                <div
                  className={`max-w-[78%] rounded-xl px-3.5 py-2 paper-bubble text-[13.5px] leading-relaxed ${
                    isCustomer
                      ? 'bg-[#FCFBF8] text-[#22201C] rounded-bl-sm'
                      : isOps
                        ? 'bg-[#F4EFE6] text-[#3F3120] rounded-br-sm border border-[#E0D5C2]'
                        : 'bg-[#E6EFEA] text-[#182B24] rounded-br-sm border border-[#D3E2DA]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3 mb-0.5">
                    <span className={`text-[10px] font-semibold ${isOps ? 'text-[#7A5E3E]' : 'opacity-65'}`}>
                      {isCustomer
                        ? showMasked
                          ? 'Customer'
                          : customerFirst
                        : isOps
                          ? m.tag || operatorName
                          : 'Dellivery'}
                    </span>
                    {m.tag && !isOps && (
                      <span className="font-mono text-[9px] px-1.5 rounded bg-black/[0.04] text-[#3E3A33]">
                        {m.tag}
                      </span>
                    )}
                  </div>
                  <p className="whitespace-pre-wrap break-words">{displayText}</p>
                  <div className="flex items-center justify-end gap-1 mt-1 text-[10px] text-[#7A7367]">
                    <span>{fmtTime(m.created_at)}</span>
                    {!isCustomer && <CheckCheck className="w-3.5 h-3.5 text-[#1B4D3E]/70" />}
                  </div>
                </div>
                {!isCustomer && (
                  <div
                    className={`w-5 h-5 rounded-full text-[9px] font-semibold flex items-center justify-center shrink-0 mb-0.5 ${
                      isOps ? 'bg-[#7A5E3E] text-[#FCFBF8]' : 'bg-[#1B4D3E] text-[#FCFBF8]'
                    }`}
                    title={isOps ? operatorName : 'Dellivery'}
                  >
                    {isOps ? opsInitial : 'd.'}
                  </div>
                )}
              </div>
            </React.Fragment>
          );
        })}

        {sending && mode === 'customer' && (
          <div className="flex items-end justify-end gap-1.5">
            <div className="rounded-xl rounded-br-sm px-3.5 py-2 bg-[#E6EFEA] border border-[#D3E2DA] paper-bubble text-[12px] text-[#1B4D3E] italic">
              Dellivery is typing…
            </div>
            <div className="w-5 h-5 rounded-full bg-[#1B4D3E] text-[#FCFBF8] text-[9px] font-semibold flex items-center justify-center shrink-0 mb-0.5">
              d.
            </div>
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Composer */}
      <form onSubmit={handleSubmit} className="p-3 border-t border-[#E3DDD1] bg-[#F6F3ED] space-y-2">
        <div className="text-[11px] text-[#6B655B]">
          {mode === 'ops'
            ? `Sending personally as ${operatorName}`
            : conversation.opt_out
              ? 'Customer opted out — send a test line to confirm auto-reply stays silent'
              : 'Test as customer (EN / Hinglish / हिंदी / தமிழ்)'}
        </div>

        {!(conversation.opt_out && mode === 'ops') && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {chips.map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={sending}
                onClick={() => (mode === 'ops' ? setDraft(chip) : void sendText(chip))}
                className="text-[11px] px-2.5 py-1 rounded border border-[#D8D1C4] bg-[#FCFBF8] hover:bg-[#EBF1ED] hover:border-[#1B4D3E]/40 text-[#3A352D] whitespace-nowrap transition cursor-pointer disabled:opacity-40"
                title={mode === 'ops' ? 'Insert draft reply' : 'Send as customer'}
              >
                {chip.length > 38 ? `${chip.slice(0, 36)}…` : chip}
              </button>
            ))}
          </div>
        )}

        <div className="flex items-center gap-2">
          <input
            type="text"
            value={draft}
            disabled={sending || (conversation.opt_out && mode === 'ops')}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={
              mode === 'ops'
                ? `Write a reply as ${operatorName}…`
                : 'Type a customer message (e.g. "kal shaam ko bhej do" or "VIT College")…'
            }
            className="flex-1 px-3 py-2 text-xs rounded border border-[#D4CCC0] bg-[#FCFBF8] text-[#22201C] placeholder:text-[#8A8275] focus:outline-none focus:border-[#1B4D3E]"
          />
          <button
            type="submit"
            disabled={sending || !draft.trim() || (conversation.opt_out && mode === 'ops')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded text-xs font-medium bg-[#1B4D3E] text-[#FCFBF8] hover:bg-[#143A2E] disabled:opacity-40 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" /> {sending ? 'Sending…' : 'Send'}
          </button>
        </div>
      </form>
    </section>
  );
};
