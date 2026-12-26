export type ReasonCode =
  | 'CUSTOMER_NOT_REACHABLE'
  | 'ADDRESS_ISSUE'
  | 'FUTURE_DELIVERY_REQUESTED'
  | 'CUSTOMER_REFUSED'
  | 'COD_NOT_READY';

export type Language = 'en' | 'hinglish' | 'hi' | 'ta';

export type DeliverySlot = 'morning' | 'afternoon' | 'evening';

export type ConversationStatus =
  | 'active'
  | 'awaiting_confirmation'
  | 'reminder_sent'
  | 'resolved_rescued'
  | 'resolved_rto'
  | 'escalated_human'
  | 'opted_out'
  | 'closed_polite';

export type OutcomeAction =
  | 'reattempt'
  | 'address_update'
  | 'prepaid'
  | 'rto'
  | 'opt_out'
  | 'close_politely'
  | 'redirect'
  | 'no_promise'
  | 'no_reply';

export interface NdrAddress {
  line1: string;
  landmark?: string;
  city: string;
  pincode: string;
}

export interface NdrCustomer {
  name: string;
  phone: string;
  preferred_language: 'en' | 'hi' | 'ta' | null;
}

export interface NdrItem {
  sku: string;
  name: string;
  qty: number;
}

export interface NdrEvent {
  ndr_id: string;
  awb: string;
  brand: string;
  reason_code: ReasonCode;
  courier_remark: string;
  attempt_no: number;
  attempted_at: string;
  payment_mode: 'COD' | 'PREPAID';
  cod_amount: number;
  customer: NdrCustomer;
  address: NdrAddress;
  items: NdrItem[];
}

export interface PendingOutcome {
  action: 'reattempt' | 'address_update' | 'prepaid' | 'rto';
  date?: string; // YYYY-MM-DD
  day_offset?: number;
  slot?: DeliverySlot;
  line1?: string;
  landmark?: string;
  pincode?: string;
  city?: string;
  summary?: string;
}

export interface ConversationState {
  id: string;
  awb: string;
  ndr_id: string;
  brand: string;
  reason_code: ReasonCode;
  attempt_no: number;
  language: Language;
  status: ConversationStatus;
  takeover_active: boolean;
  takeover_agent: string | null;
  reminder_count: number;
  opt_out: boolean;
  tms_api_key: string | null;
  tms_base_url: string | null;
  tms_write_status: 'pending' | 'synced' | 'failed' | 'none';
  tms_payment_link: string | null;
  last_idempotency_key: string | null;
  outcome_action: OutcomeAction | null;
  pending_outcome: PendingOutcome | null;
  draft_address: Partial<{ line1: string; landmark: string; pincode: string }>;
  draft_slot: Partial<{ date: string; day_offset: number; slot: DeliverySlot }>;
  ndr_payload: NdrEvent;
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
  language: Language;
  tag?: string;
  created_at: string;
}

export interface TimelineEvent {
  id: string;
  awb: string;
  conversation_id: string | null;
  event_type: string;
  actor: 'system' | 'agent' | 'customer' | 'human_ops' | 'tms';
  summary: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface BrandConfig {
  brand: string;
  tone: 'friendly' | 'formal' | 'crisp';
  allowed_actions: Array<'reattempt' | 'address_update' | 'prepaid' | 'rto'>;
  languages: Language[];
  support_phone: string;
  auto_rto_on_second_refusal: boolean;
  updated_at: string;
}

export interface PromptAuditEntry {
  id: string;
  conversation_id: string;
  provider: string;
  masked_prompt: string;
  pii_redactions: string[];
  response_preview: string;
  cost_inr: number;
  created_at: string;
}

export interface VoiceCallRecord {
  id: string;
  conversation_id: string;
  awb: string;
  status: 'queued' | 'ringing' | 'completed_callback' | 'no_answer';
  script_lang: Language;
  script_text: string;
  provider: 'twilio_stub' | 'exotel_stub';
  created_at: string;
}

export interface PincodeInfo {
  pincode: string;
  serviceable: boolean;
  city?: string;
  state?: string;
  hub?: string;
  cod_allowed?: boolean;
  source: 'tms' | 'local_directory' | 'format_check';
  reason?: string;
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
