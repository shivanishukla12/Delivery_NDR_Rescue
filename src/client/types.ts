export interface NdrPayload {
  ndr_id: string;
  awb: string;
  brand: string;
  reason_code: string;
  courier_remark: string;
  attempt_no: number;
  attempted_at: string;
  payment_mode: 'COD' | 'PREPAID';
  cod_amount: number;
  customer: {
    name: string;
    phone: string;
    preferred_language: string | null;
  };
  address: {
    line1: string;
    landmark?: string;
    city: string;
    pincode: string;
  };
  items: Array<{ sku: string; name: string; qty: number }>;
}

export interface Conversation {
  id: string;
  awb: string;
  ndr_id: string;
  brand: string;
  reason_code: string;
  attempt_no: number;
  language: 'en' | 'hinglish' | 'hi' | 'ta';
  status: string;
  takeover_active: boolean;
  takeover_agent: string | null;
  reminder_count: number;
  opt_out: boolean;
  tms_write_status: 'pending' | 'synced' | 'failed' | 'none';
  tms_payment_link: string | null;
  last_idempotency_key: string | null;
  outcome_action: string | null;
  ndr_payload: NdrPayload;
  llm_calls: number;
  whatsapp_messages_sent: number;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  first_outbound_at: string | null;
  last_customer_at: string | null;
}

export interface ChatMessage {
  id: string;
  conversation_id: string;
  sender: 'agent' | 'customer' | 'human_ops' | 'system';
  text: string;
  masked_text: string;
  language: string;
  tag?: string;
  created_at: string;
}

export interface TimelineEvent {
  id: string;
  awb: string;
  conversation_id: string | null;
  event_type: string;
  actor: string;
  summary: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface OpsMetrics {
  total_conversations: number;
  contacted: number;
  resolved: number;
  rescued: number;
  rto_confirmed: number;
  escalated_human: number;
  opted_out: number;
  closed_polite: number;
  awaiting_reply: number;
  rescued_pct: number;
  median_resolve_minutes: number | null;
  estimated_rto_saved_inr: number;
  total_automation_cost_inr: number;
  cost_per_rescued_inr: number;
  attempt2_share_pct: number;
}

export interface BrandConfig {
  brand: string;
  tone: 'friendly' | 'formal' | 'crisp';
  allowed_actions: Array<'reattempt' | 'address_update' | 'prepaid' | 'rto'>;
  languages: Array<'en' | 'hinglish' | 'hi' | 'ta'>;
  support_phone: string;
  auto_rto_on_second_refusal: boolean;
  updated_at: string;
}

export interface VoiceCallRecord {
  id: string;
  conversation_id: string;
  awb: string;
  status: string;
  script_lang: string;
  script_text: string;
  provider: string;
  created_at: string;
}

export interface SampleAwb {
  awb: string;
  brand: string;
  reason_code: string;
  attempt_no: number;
  city: string;
  preferred_language: string | null;
  cod_amount: number;
}

export interface PromptAudit {
  id: string;
  conversation_id: string;
  provider: string;
  masked_prompt: string;
  pii_redactions: string[];
  response_preview: string;
  cost_inr: number;
  created_at: string;
}

export interface EvalReport {
  total: number;
  passed: number;
  accuracy_pct: number;
  avg_cost_per_rescued_inr: number;
  total_cost_inr: number;
  rescued_count: number;
  rto_saved_estimate_inr: number;
  by_language: Record<string, { passed: number; total: number; accuracy_pct: number }>;
  by_action: Record<string, { passed: number; total: number; accuracy_pct: number }>;
  failures: Array<{ id: string; language: string; expected: string; actual: string; turns: string[] }>;
  generated_at: string;
}
