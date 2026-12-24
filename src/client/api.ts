import type {
  BrandConfig,
  ChatMessage,
  Conversation,
  EvalReport,
  OpsMetrics,
  PromptAudit,
  SampleAwb,
  TimelineEvent,
  VoiceCallRecord,
} from './types';

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error((err as { error?: string }).error || `Request failed: ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  getMetrics: () => jsonFetch<OpsMetrics>('/api/ops/metrics'),
  listConversations: (params: Record<string, string>) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v && v !== 'all')).toString();
    return jsonFetch<{ conversations: Conversation[] }>(`/api/ops/conversations${qs ? `?${qs}` : ''}`);
  },
  getConversationDetail: (id: string) =>
    jsonFetch<{
      conversation: Conversation;
      messages: ChatMessage[];
      timeline: TimelineEvent[];
      voice_calls: VoiceCallRecord[];
      brand_config: BrandConfig;
    }>(`/api/ops/conversations/${encodeURIComponent(id)}`),
  startConversation: (awb?: string) =>
    jsonFetch<{ conversation: Conversation; messages: ChatMessage[] }>('/api/ops/conversations/start', {
      method: 'POST',
      body: JSON.stringify({ awb }),
    }),
  sendCustomerMessage: (id: string, text: string) =>
    jsonFetch<{ conversation: Conversation; messages: ChatMessage[]; timeline: TimelineEvent[] }>(
      `/api/ops/conversations/${encodeURIComponent(id)}/customer-message`,
      { method: 'POST', body: JSON.stringify({ text }) },
    ),
  toggleTakeover: (id: string, active: boolean, agent_name = 'Fatima (NDR Desk)') =>
    jsonFetch<{ conversation: Conversation; timeline: TimelineEvent[] }>(
      `/api/ops/conversations/${encodeURIComponent(id)}/takeover`,
      { method: 'POST', body: JSON.stringify({ active, agent_name }) },
    ),
  sendOpsReply: (id: string, text: string, agent_name = 'Fatima (NDR Desk)') =>
    jsonFetch<{ conversation: Conversation; messages: ChatMessage[]; timeline: TimelineEvent[] }>(
      `/api/ops/conversations/${encodeURIComponent(id)}/ops-reply`,
      { method: 'POST', body: JSON.stringify({ text, agent_name }) },
    ),
  triggerVoiceCall: (id: string, provider: 'twilio_stub' | 'exotel_stub' = 'exotel_stub') =>
    jsonFetch<{ voice_call: VoiceCallRecord; timeline: TimelineEvent[] }>(
      `/api/ops/conversations/${encodeURIComponent(id)}/voice-call`,
      { method: 'POST', body: JSON.stringify({ provider }) },
    ),
  listBrands: () => jsonFetch<{ brands: BrandConfig[] }>('/api/brands'),
  updateBrand: (brand: string, patch: Partial<BrandConfig>) =>
    jsonFetch<{ brand: BrandConfig }>(`/api/brands/${encodeURIComponent(brand)}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
  listSampleAwbs: () => jsonFetch<{ awbs: SampleAwb[] }>('/api/ops/sample-awbs'),
  listPromptAudits: () => jsonFetch<{ audits: PromptAudit[] }>('/api/ops/prompt-audits'),
  getEvalReport: () => jsonFetch<EvalReport>('/api/ops/eval-report'),
  runReminders: () => jsonFetch<{ reminded: number; escalated: number }>('/api/ops/reminders/run', { method: 'POST' }),
  checkPincode: (pincode: string) =>
    jsonFetch<{
      pincode: string;
      serviceable: boolean;
      city?: string;
      state?: string;
      hub?: string;
      cod_allowed?: boolean;
      source: string;
      reason?: string;
    }>(`/api/pincodes/${encodeURIComponent(pincode)}`),
  getHealth: () =>
    jsonFetch<{ ok: boolean; use_mock_tms: boolean; eval_hooks_enabled: boolean; llm_fallback: string }>('/api/health'),
};
