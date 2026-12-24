import React, { useEffect, useState } from 'react';
import { BarChart3, CheckCircle2, Play, Settings2, ShieldCheck, X } from 'lucide-react';
import { api } from '../api';
import type { BrandConfig, EvalReport, PromptAudit, SampleAwb } from '../types';

const ModalShell: React.FC<{
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  maxWidth?: string;
  children: React.ReactNode;
}> = ({ open, onClose, title, maxWidth = 'max-w-2xl', children }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#22201C]/40 flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`bg-[#FCFBF8] rounded-lg border border-[#DCD5C8] shadow-xl w-full ${maxWidth} max-h-[82vh] flex flex-col overflow-hidden toast-enter`}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#EAE4D9]">
          <h3 className="font-serif text-[16px] font-medium text-[#22201C] flex items-center gap-2">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="p-1 rounded hover:bg-[#EFEAE1] text-[#5C564C] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
};

export const SimulateModal: React.FC<{
  open: boolean;
  onClose: () => void;
  onStarted: (convId: string) => void;
}> = ({ open, onClose, onStarted }) => {
  const [awbs, setAwbs] = useState<SampleAwb[]>([]);
  const [selected, setSelected] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    api
      .listSampleAwbs()
      .then((r) => {
        setAwbs(r.awbs);
        if (r.awbs[0]) setSelected(r.awbs[0].awb);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load sample parcels'));
  }, [open]);

  const start = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.startConversation(selected || undefined);
      onStarted(res.conversation.id);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to start parcel chat');
    } finally {
      setLoading(false);
    }
  };

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      maxWidth="max-w-lg"
      title={
        <>
          <Play className="w-4 h-4 text-[#1B4D3E]" /> Simulate parcel chat
        </>
      }
    >
      <div className="p-4 space-y-3">
        <p className="text-xs text-[#5C564C] leading-relaxed">
          Pick a parcel from the pilot list to walk through a fresh WhatsApp thread in English, Hinglish, Hindi, or Tamil.
        </p>
        {error && <p className="text-xs text-[#9E3F27] bg-[#F8ECE7] px-2.5 py-1.5 rounded">{error}</p>}
        <select
          value={selected}
          onChange={(e) => setSelected(e.target.value)}
          className="w-full text-xs px-3 py-2 rounded border border-[#D8D1C4] bg-[#F6F3ED] font-mono text-[#22201C]"
        >
          {awbs.map((a) => (
            <option key={a.awb} value={a.awb}>
              {a.awb} · {a.brand} · {a.reason_code} · A{a.attempt_no} · {a.city} (₹{a.cod_amount})
            </option>
          ))}
        </select>
        <div className="flex justify-end gap-2 pt-2">
          <button
            onClick={onClose}
            className="px-3 py-1.5 text-xs rounded border border-[#D8D1C4] text-[#4A453D] hover:bg-[#F6F3ED] cursor-pointer"
          >
            Cancel
          </button>
          <button
            onClick={start}
            disabled={loading}
            className="px-4 py-1.5 text-xs font-medium rounded bg-[#1B4D3E] text-[#FCFBF8] hover:bg-[#143A2E] disabled:opacity-50 cursor-pointer"
          >
            {loading ? 'Starting…' : 'Start chat'}
          </button>
        </div>
      </div>
    </ModalShell>
  );
};

export const BrandConfigModal: React.FC<{
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}> = ({ open, onClose, onSaved }) => {
  const [brands, setBrands] = useState<BrandConfig[]>([]);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    api
      .listBrands()
      .then((r) => setBrands(r.brands))
      .catch((e) => setError(e instanceof Error ? e.message : 'Unable to load brand policies'));
  }, [open]);

  const updateTone = async (b: BrandConfig, tone: BrandConfig['tone']) => {
    setSaving(b.brand);
    setError('');
    try {
      const { brand: updated } = await api.updateBrand(b.brand, { tone });
      setBrands((prev) => prev.map((x) => (x.brand === updated.brand ? updated : x)));
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update tone');
    } finally {
      setSaving(null);
    }
  };

  const togglePrepaid = async (b: BrandConfig) => {
    setSaving(b.brand);
    setError('');
    try {
      const has = b.allowed_actions.includes('prepaid');
      const allowed_actions: BrandConfig['allowed_actions'] = has
        ? b.allowed_actions.filter((a) => a !== 'prepaid')
        : [...b.allowed_actions, 'prepaid'];
      const { brand: updated } = await api.updateBrand(b.brand, { allowed_actions });
      setBrands((prev) => prev.map((x) => (x.brand === updated.brand ? updated : x)));
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update prepaid policy');
    } finally {
      setSaving(null);
    }
  };

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title={
        <>
          <Settings2 className="w-4 h-4 text-[#1B4D3E]" /> Brand policies
        </>
      }
    >
      <div className="overflow-y-auto p-4 divide-y divide-[#EFEAE0]">
        <p className="text-[11.5px] text-[#6B655B] pb-3">
          Changes apply to all new outreach messages across English, Hinglish, Hindi, and Tamil.
        </p>
        {error && <p className="text-xs text-[#9E3F27] py-2">{error}</p>}
        {brands.map((b) => (
          <div key={b.brand} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-[#22201C]">{b.brand}</div>
              <div className="text-[10.5px] text-[#6B655B]">
                Support: {b.support_phone} · Languages: {b.languages.join(', ')}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={b.tone}
                disabled={saving === b.brand}
                onChange={(e) => updateTone(b, e.target.value as BrandConfig['tone'])}
                className="text-[11px] px-2 py-1 rounded border border-[#D8D1C4] bg-[#F6F3ED] text-[#22201C]"
              >
                <option value="friendly">Tone: Friendly</option>
                <option value="formal">Tone: Formal</option>
                <option value="crisp">Tone: Crisp</option>
              </select>
              <button
                onClick={() => togglePrepaid(b)}
                disabled={saving === b.brand}
                className={`text-[10.5px] font-medium px-2 py-1 rounded border cursor-pointer ${
                  b.allowed_actions.includes('prepaid')
                    ? 'border-[#1B4D3E] bg-[#EBF1ED] text-[#1B4D3E]'
                    : 'border-[#D8D1C4] bg-[#F6F3ED] text-[#6B655B]'
                }`}
              >
                Prepaid {b.allowed_actions.includes('prepaid') ? 'ON' : 'OFF'}
              </button>
            </div>
          </div>
        ))}
      </div>
    </ModalShell>
  );
};

export const PromptAuditModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const [audits, setAudits] = useState<PromptAudit[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setError('');
    api
      .listPromptAudits()
      .then((r) => setAudits(r.audits))
      .catch((e) => setError(e instanceof Error ? e.message : 'Unable to load privacy log'))
      .finally(() => setLoading(false));
  }, [open]);

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title={
        <>
          <ShieldCheck className="w-4 h-4 text-[#1B4D3E]" /> Privacy log
        </>
      }
    >
      <div className="overflow-y-auto p-4 space-y-3">
        <p className="text-[11.5px] text-[#6B655B]">
          Customer names, phone numbers, emails, street lines, and pincodes are stripped by{' '}
          <span className="font-mono">maskPii()</span> before any optional external model call leaves this server.
        </p>
        {loading && <p className="text-xs text-[#6B655B]">Loading…</p>}
        {error && <p className="text-xs text-[#9E3F27]">{error}</p>}
        {!loading && !error && audits.length === 0 && (
          <div className="rounded border border-dashed border-[#D8D1C4] bg-[#F6F3ED] p-5 text-center space-y-1">
            <p className="text-xs font-medium text-[#22201C]">No external calls recorded</p>
            <p className="text-[11px] text-[#6B655B]">
              Replies are running locally at ₹0 cost. Masked payloads appear here if an OpenAI or Gemini key is added.
            </p>
          </div>
        )}
        {audits.map((a) => (
          <div key={a.id} className="rounded border border-[#E3DDD1] bg-[#F6F3ED] p-3 space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[10.5px]">
              <span className="font-mono font-semibold text-[#1B4D3E]">{a.provider}</span>
              <span className="text-[#837B6F]">
                ₹{a.cost_inr.toFixed(2)} · {new Date(a.created_at).toLocaleString('en-IN')}
              </span>
            </div>
            {a.pii_redactions.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {a.pii_redactions.map((tag) => (
                  <span
                    key={tag}
                    className="text-[9.5px] font-medium px-1.5 py-0.5 rounded bg-[#EBF1ED] text-[#1B4D3E]"
                  >
                    hidden: {tag}
                  </span>
                ))}
              </div>
            )}
            <pre className="text-[10px] font-mono bg-[#FCFBF8] border border-[#E3DDD1] rounded p-2 whitespace-pre-wrap break-words text-[#3A352D]">
              {a.masked_prompt}
            </pre>
            <div className="text-[10.5px] text-[#5C564C]">
              <span className="font-semibold">Reply preview:</span> {a.response_preview}
            </div>
          </div>
        ))}
      </div>
    </ModalShell>
  );
};

export const EvalReportModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const [report, setReport] = useState<EvalReport | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    api
      .getEvalReport()
      .then((r) => setReport(r))
      .catch((e) => setError(e instanceof Error ? e.message : 'Unable to load test report'));
  }, [open]);

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title={
        <>
          <BarChart3 className="w-4 h-4 text-[#1B4D3E]" /> Test report (300 threads)
        </>
      }
    >
      <div className="overflow-y-auto p-4 space-y-4">
        {error && <p className="text-xs text-[#9E3F27]">{error}</p>}
        {report && (
          <>
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded border border-[#D8E5DD] bg-[#EBF1ED] p-3">
                <div className="text-[11px] text-[#4C645A]">Outcome accuracy</div>
                <div className="font-serif text-2xl font-medium text-[#1B4D3E] flex items-center gap-1">
                  {report.accuracy_pct}% <CheckCircle2 className="w-4 h-4" />
                </div>
                <div className="text-[10.5px] text-[#5E736A]">
                  {report.passed} / {report.total} passed
                </div>
              </div>
              <div className="rounded border border-[#E3DDD1] bg-[#F6F3ED] p-3">
                <div className="text-[11px] text-[#6B655B]">Cost / rescue</div>
                <div className="font-serif text-2xl font-medium text-[#1B4D3E]">
                  ₹{report.avg_cost_per_rescued_inr.toFixed(2)}
                </div>
                <div className="text-[10.5px] text-[#837B6F]">₹10.00 ceiling</div>
              </div>
              <div className="rounded border border-[#E3DDD1] bg-[#F6F3ED] p-3">
                <div className="text-[11px] text-[#6B655B]">RTO avoided</div>
                <div className="font-serif text-2xl font-medium text-[#22201C]">
                  ₹{report.rto_saved_estimate_inr.toLocaleString('en-IN')}
                </div>
                <div className="text-[10.5px] text-[#837B6F]">{report.rescued_count} saved parcels</div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <h4 className="text-xs font-semibold text-[#3A352D] mb-1.5">By language</h4>
                <div className="space-y-1">
                  {Object.entries(report.by_language).map(([lang, s]) => (
                    <div key={lang} className="flex justify-between text-xs px-2.5 py-1 rounded bg-[#F6F3ED]">
                      <span className="font-mono text-[#3A352D]">{lang}</span>
                      <span className="font-medium text-[#1B4D3E]">
                        {s.accuracy_pct}% ({s.passed}/{s.total})
                      </span>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <h4 className="text-xs font-semibold text-[#3A352D] mb-1.5">By outcome</h4>
                <div className="space-y-1">
                  {Object.entries(report.by_action).map(([act, s]) => (
                    <div key={act} className="flex justify-between text-xs px-2.5 py-1 rounded bg-[#F6F3ED]">
                      <span className="font-mono text-[#3A352D]">{act}</span>
                      <span className="font-medium text-[#1B4D3E]">
                        {s.accuracy_pct}% ({s.passed}/{s.total})
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {report.failures.length > 0 && (
              <div>
                <h4 className="text-xs font-semibold text-[#9E3F27] mb-1">
                  Sample mismatches ({report.failures.length})
                </h4>
                <div className="space-y-1 text-[11px] font-mono bg-[#F8ECE7] text-[#7D321E] p-2 rounded">
                  {report.failures.slice(0, 5).map((f) => (
                    <div key={f.id}>
                      {f.id} ({f.language}): expected {f.expected}, got {f.actual}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </ModalShell>
  );
};
