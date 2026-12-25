import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  Play,
  Settings2,
  ShieldCheck,
} from 'lucide-react';
import { api } from './api';
import { ChatPanel } from './components/ChatPanel';
import { ConversationList } from './components/ConversationList';
import { BrandConfigModal, EvalReportModal, PromptAuditModal, SimulateModal } from './components/Modals';
import { OpsMetricsBar } from './components/OpsMetricsBar';
import { ShipmentTimeline } from './components/ShipmentTimeline';
import type { ChatMessage, Conversation, OpsMetrics, TimelineEvent, VoiceCallRecord } from './types';

const OPERATORS = ['Fatima (NDR Desk)', 'Rohan (NDR Desk)', 'Meera (Escalations)', 'Arjun (Pilot Ops)'];

function timeOfDayLabel(date: Date = new Date()): string {
  const hr = date.getHours();
  if (hr >= 5 && hr <= 11) return 'Morning';
  if (hr >= 12 && hr <= 16) return 'Afternoon';
  if (hr >= 17 && hr <= 20) return 'Evening';
  return 'Night';
}

export default function App() {
  const [metrics, setMetrics] = useState<OpsMetrics | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedConv, setSelectedConv] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [timeline, setTimeline] = useState<TimelineEvent[]>([]);
  const [voiceCalls, setVoiceCalls] = useState<VoiceCallRecord[]>([]);
  const [brands, setBrands] = useState<string[]>([]);
  const [healthLabel, setHealthLabel] = useState('Sandbox');
  const [focusAttempt2, setFocusAttempt2] = useState(false);
  const [dayPart, setDayPart] = useState<string>(() => timeOfDayLabel());
  const [operatorName, setOperatorName] = useState<string>(() => {
    try {
      return localStorage.getItem('dellivery_ops_name') || OPERATORS[0];
    } catch {
      return OPERATORS[0];
    }
  });

  const [filters, setFilters] = useState({
    status: 'all',
    reason: 'all',
    language: 'all',
    brand: 'all',
    search: '',
  });

  const [simOpen, setSimOpen] = useState(false);
  const [brandsOpen, setBrandsOpen] = useState(false);
  const [evalOpen, setEvalOpen] = useState(false);
  const [auditOpen, setAuditOpen] = useState(false);
  const [toast, setToast] = useState<{ msg: string; kind: 'ok' | 'err' } | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = useCallback((msg: string, kind: 'ok' | 'err' = 'ok') => {
    setToast({ msg, kind });
    setTimeout(() => setToast(null), 3000);
  }, []);

  // Keep time-of-day label synced to local clock
  useEffect(() => {
    const id = window.setInterval(() => setDayPart(timeOfDayLabel()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  // Press "/" to jump straight to queue search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (document.activeElement?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      e.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const refreshList = useCallback(async () => {
    try {
      const [m, list] = await Promise.all([api.getMetrics(), api.listConversations(filters)]);
      setMetrics(m);
      setConversations(list.conversations);
      setBrands((prev) => {
        const merged = new Set([...prev, ...list.conversations.map((c) => c.brand)]);
        return Array.from(merged).sort();
      });
      if (!selectedId && list.conversations[0]) {
        setSelectedId(list.conversations[0].id);
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not refresh queue', 'err');
    }
  }, [filters, selectedId, showToast]);

  const refreshDetail = useCallback(
    async (id: string) => {
      try {
        const d = await api.getConversationDetail(id);
        setSelectedConv(d.conversation);
        setMessages(d.messages);
        setTimeline(d.timeline);
        setVoiceCalls(d.voice_calls);
      } catch (e) {
        showToast(e instanceof Error ? e.message : 'Could not load parcel thread', 'err');
      }
    },
    [showToast],
  );

  useEffect(() => {
    api
      .getHealth()
      .then((h) => setHealthLabel(h.use_mock_tms ? 'Local sandbox' : 'Live TMS'))
      .catch(() => setHealthLabel('Reconnecting…'));
    api.listBrands().then((b) => setBrands(b.brands.map((x) => x.brand))).catch(() => undefined);
  }, []);

  useEffect(() => {
    void refreshList();
  }, [refreshList]);

  useEffect(() => {
    if (selectedId) {
      void refreshDetail(selectedId);
    }
  }, [selectedId, refreshDetail]);

  const handleOperatorChange = (name: string) => {
    setOperatorName(name);
    try {
      localStorage.setItem('dellivery_ops_name', name);
    } catch {
      // ignore storage errors
    }
    showToast(`Signed in as ${name}`);
  };

  const handleSendCustomer = async (text: string) => {
    if (!selectedId) return;
    try {
      const res = await api.sendCustomerMessage(selectedId, text);
      setSelectedConv(res.conversation);
      setMessages(res.messages);
      setTimeline(res.timeline);
      await refreshList();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Failed to send message', 'err');
    }
  };

  const handleSendOps = async (text: string) => {
    if (!selectedId) return;
    try {
      const res = await api.sendOpsReply(selectedId, text, operatorName);
      setSelectedConv(res.conversation);
      setMessages(res.messages);
      setTimeline(res.timeline);
      await refreshList();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Failed to send desk reply', 'err');
    }
  };

  const handleToggleTakeover = async (active: boolean) => {
    if (!selectedId) return;
    try {
      const res = await api.toggleTakeover(selectedId, active, operatorName);
      setSelectedConv(res.conversation);
      setTimeline(res.timeline);
      showToast(active ? `${operatorName} took over this thread.` : 'Auto-reply resumed.');
      await refreshList();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not update takeover state', 'err');
    }
  };

  const handleTriggerVoice = async () => {
    if (!selectedId) return;
    try {
      const res = await api.triggerVoiceCall(selectedId, 'exotel_stub');
      setVoiceCalls((prev) => [res.voice_call, ...prev]);
      setTimeline(res.timeline);
      showToast('Outbound call queued.');
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not queue call', 'err');
    }
  };

  const handleRunReminders = async () => {
    try {
      const res = await api.runReminders();
      showToast(`Sweep done: ${res.reminded} reminded · ${res.escalated} sent to desk.`);
      await refreshList();
      if (selectedId) await refreshDetail(selectedId);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Reminder sweep failed', 'err');
    }
  };

  const savedToday = metrics && metrics.rescued > 0 ? ` · ${metrics.rescued} saved today` : '';

  return (
    <div className="h-screen flex flex-col overflow-hidden bg-[#F6F3ED] text-[#22201C]">
      {/* Top Bar */}
      <header className="px-4 py-2.5 bg-[#FCFBF8] border-b border-[#E3DDD1] flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded bg-[#1B4D3E] flex items-center justify-center text-[#FCFBF8] font-serif text-[17px] leading-none font-semibold">
            d.
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="font-serif text-[17px] leading-none font-semibold tracking-tight text-[#22201C]">
                Dellivery NDR Desk
              </h1>
              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#EFEAE1] text-[#5C564C]">
                {healthLabel}
              </span>
            </div>
            <p className="text-[11px] text-[#6B655B] mt-0.5">
              {dayPart} · {operatorName} · Gurugram shift{savedToday}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <select
            value={operatorName}
            onChange={(e) => handleOperatorChange(e.target.value)}
            title="Switch active desk operator"
            className="text-[11px] px-2 py-1.5 rounded border border-[#D8D1C4] bg-[#F6F3ED] text-[#3A352D] cursor-pointer"
          >
            {OPERATORS.map((op) => (
              <option key={op} value={op}>
                {op}
              </option>
            ))}
          </select>
          <button
            onClick={() => setAuditOpen(true)}
            className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded border border-[#D8D1C4] bg-[#FCFBF8] hover:bg-[#F6F3ED] text-[#3A352D] cursor-pointer"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-[#1B4D3E]" /> Privacy log
          </button>
          <button
            onClick={() => setEvalOpen(true)}
            className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded border border-[#D8D1C4] bg-[#FCFBF8] hover:bg-[#F6F3ED] text-[#3A352D] cursor-pointer"
          >
            <BarChart3 className="w-3.5 h-3.5 text-[#1B4D3E]" /> Test report
          </button>
          <button
            onClick={() => setBrandsOpen(true)}
            className="inline-flex items-center gap-1 text-xs px-2.5 py-1.5 rounded border border-[#D8D1C4] bg-[#FCFBF8] hover:bg-[#F6F3ED] text-[#3A352D] cursor-pointer"
          >
            <Settings2 className="w-3.5 h-3.5 text-[#1B4D3E]" /> Brands
          </button>
          <button
            onClick={() => setSimOpen(true)}
            className="inline-flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded bg-[#1B4D3E] text-[#FCFBF8] hover:bg-[#143A2E] cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" /> Simulate
          </button>
        </div>
      </header>

      {/* Metrics Strip */}
      <OpsMetricsBar metrics={metrics} />

      {/* Main 3-Pane Workspace */}
      <main className="flex-1 grid grid-cols-1 lg:grid-cols-[305px_minmax(0,1fr)_315px] min-h-0 overflow-hidden">
        <ConversationList
          conversations={conversations}
          selectedId={selectedId}
          onSelect={(id) => setSelectedId(id)}
          filters={filters}
          onFilterChange={(patch) => setFilters((prev) => ({ ...prev, ...patch }))}
          onResetFilters={() => setFilters({ status: 'all', reason: 'all', language: 'all', brand: 'all', search: '' })}
          onRunReminders={handleRunReminders}
          brands={brands}
          focusAttempt2={focusAttempt2}
          onToggleFocusAttempt2={setFocusAttempt2}
          searchInputRef={searchInputRef}
        />
        <ChatPanel
          conversation={selectedConv}
          messages={messages}
          operatorName={operatorName}
          onSendCustomer={handleSendCustomer}
          onSendOps={handleSendOps}
          onToggleTakeover={handleToggleTakeover}
          onTriggerVoice={handleTriggerVoice}
          onCopied={(msg) => showToast(msg)}
        />
        <ShipmentTimeline conversation={selectedConv} timeline={timeline} voiceCalls={voiceCalls} />
      </main>

      {/* Modals */}
      <SimulateModal
        open={simOpen}
        onClose={() => setSimOpen(false)}
        onStarted={async (id) => {
          setSelectedId(id);
          showToast('Started a fresh parcel chat.');
          await refreshList();
          await refreshDetail(id);
        }}
      />
      <BrandConfigModal
        open={brandsOpen}
        onClose={() => setBrandsOpen(false)}
        onSaved={() => showToast('Brand policy saved.')}
      />
      <PromptAuditModal open={auditOpen} onClose={() => setAuditOpen(false)} />
      <EvalReportModal open={evalOpen} onClose={() => setEvalOpen(false)} />

      {toast && (
        <div
          className={`fixed bottom-4 right-4 z-50 px-3.5 py-2 rounded text-xs shadow-lg flex items-center gap-1.5 toast-enter ${
            toast.kind === 'err' ? 'bg-[#9E3F27] text-[#FCFBF8]' : 'bg-[#22201C] text-[#FCFBF8]'
          }`}
        >
          {toast.kind === 'err' ? (
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5 text-[#8DC3A7] shrink-0" />
          )}
          <span>{toast.msg}</span>
        </div>
      )}
    </div>
  );
}
