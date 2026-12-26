import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { DEFAULT_BRAND_CONFIGS, fallbackBrandConfig } from './brands.js';
import type {
  BrandConfig,
  ChatMessage,
  ConversationState,
  ConversationStatus,
  Language,
  OpsMetrics,
  PromptAuditEntry,
  ReasonCode,
  TimelineEvent,
  VoiceCallRecord,
} from './types.js';

export interface IdempotencyLedgerRow {
  key: string;
  awb: string;
  action: string;
  payload_json: string;
  status: 'in_flight' | 'succeeded' | 'failed';
  response_json: string | null;
  created_at: string;
  updated_at: string;
}

export class AppStore {
  private db: DatabaseSync;

  constructor(dbPath: string = config.dbPath) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.initSchema();
    this.seedDefaultBrands();
  }

  private initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        awb TEXT NOT NULL,
        ndr_id TEXT NOT NULL,
        brand TEXT NOT NULL,
        reason_code TEXT NOT NULL,
        attempt_no INTEGER NOT NULL DEFAULT 1,
        language TEXT NOT NULL DEFAULT 'en',
        status TEXT NOT NULL DEFAULT 'active',
        takeover_active INTEGER NOT NULL DEFAULT 0,
        takeover_agent TEXT,
        reminder_count INTEGER NOT NULL DEFAULT 0,
        opt_out INTEGER NOT NULL DEFAULT 0,
        tms_api_key TEXT,
        tms_base_url TEXT,
        tms_write_status TEXT NOT NULL DEFAULT 'none',
        tms_payment_link TEXT,
        last_idempotency_key TEXT,
        outcome_action TEXT,
        pending_outcome_json TEXT,
        draft_address_json TEXT NOT NULL DEFAULT '{}',
        draft_slot_json TEXT NOT NULL DEFAULT '{}',
        ndr_payload_json TEXT NOT NULL,
        llm_calls INTEGER NOT NULL DEFAULT 0,
        whatsapp_messages_sent INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        resolved_at TEXT,
        first_outbound_at TEXT,
        last_customer_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_conversations_awb ON conversations(awb);
      CREATE INDEX IF NOT EXISTS idx_conversations_status ON conversations(status);
      CREATE INDEX IF NOT EXISTS idx_conversations_brand ON conversations(brand);

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        sender TEXT NOT NULL,
        text TEXT NOT NULL,
        masked_text TEXT NOT NULL,
        language TEXT NOT NULL,
        tag TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id);

      CREATE TABLE IF NOT EXISTS timeline_events (
        id TEXT PRIMARY KEY,
        awb TEXT NOT NULL,
        conversation_id TEXT,
        event_type TEXT NOT NULL,
        actor TEXT NOT NULL,
        summary TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_timeline_awb ON timeline_events(awb);
      CREATE INDEX IF NOT EXISTS idx_timeline_conv ON timeline_events(conversation_id);

      CREATE TABLE IF NOT EXISTS idempotency_ledger (
        key TEXT PRIMARY KEY,
        awb TEXT NOT NULL,
        action TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL,
        response_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS brand_configs (
        brand TEXT PRIMARY KEY,
        tone TEXT NOT NULL,
        allowed_actions_json TEXT NOT NULL,
        languages_json TEXT NOT NULL,
        support_phone TEXT NOT NULL,
        auto_rto_on_second_refusal INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS prompt_audits (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        masked_prompt TEXT NOT NULL,
        pii_redactions_json TEXT NOT NULL,
        response_preview TEXT NOT NULL,
        cost_inr REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS voice_calls (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        awb TEXT NOT NULL,
        status TEXT NOT NULL,
        script_lang TEXT NOT NULL,
        script_text TEXT NOT NULL,
        provider TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS opt_outs (
        phone TEXT PRIMARY KEY,
        awb TEXT,
        reason TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);

    // Safe migration for existing databases created before tms_base_url was added
    const cols = this.db.prepare('PRAGMA table_info(conversations)').all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'tms_base_url')) {
      this.db.exec('ALTER TABLE conversations ADD COLUMN tms_base_url TEXT');
    }
  }

  private seedDefaultBrands() {
    const stmt = this.db.prepare(`
      INSERT OR IGNORE INTO brand_configs
      (brand, tone, allowed_actions_json, languages_json, support_phone, auto_rto_on_second_refusal, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const b of DEFAULT_BRAND_CONFIGS) {
      stmt.run(
        b.brand,
        b.tone,
        JSON.stringify(b.allowed_actions),
        JSON.stringify(b.languages),
        b.support_phone,
        b.auto_rto_on_second_refusal ? 1 : 0,
        b.updated_at,
      );
    }
  }

  private rowToConversation(row: Record<string, unknown>): ConversationState {
    return {
      id: String(row.id),
      awb: String(row.awb),
      ndr_id: String(row.ndr_id),
      brand: String(row.brand),
      reason_code: row.reason_code as ReasonCode,
      attempt_no: Number(row.attempt_no),
      language: row.language as Language,
      status: row.status as ConversationStatus,
      takeover_active: Boolean(row.takeover_active),
      takeover_agent: row.takeover_agent ? String(row.takeover_agent) : null,
      reminder_count: Number(row.reminder_count),
      opt_out: Boolean(row.opt_out),
      tms_api_key: row.tms_api_key ? String(row.tms_api_key) : null,
      tms_base_url: row.tms_base_url ? String(row.tms_base_url) : null,
      tms_write_status: (row.tms_write_status as ConversationState['tms_write_status']) || 'none',
      tms_payment_link: row.tms_payment_link ? String(row.tms_payment_link) : null,
      last_idempotency_key: row.last_idempotency_key ? String(row.last_idempotency_key) : null,
      outcome_action: row.outcome_action ? (String(row.outcome_action) as ConversationState['outcome_action']) : null,
      pending_outcome: row.pending_outcome_json ? JSON.parse(String(row.pending_outcome_json)) : null,
      draft_address: JSON.parse(String(row.draft_address_json || '{}')),
      draft_slot: JSON.parse(String(row.draft_slot_json || '{}')),
      ndr_payload: JSON.parse(String(row.ndr_payload_json)),
      llm_calls: Number(row.llm_calls),
      whatsapp_messages_sent: Number(row.whatsapp_messages_sent),
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
      resolved_at: row.resolved_at ? String(row.resolved_at) : null,
      first_outbound_at: row.first_outbound_at ? String(row.first_outbound_at) : null,
      last_customer_at: row.last_customer_at ? String(row.last_customer_at) : null,
    };
  }

  upsertConversation(conv: ConversationState): void {
    const stmt = this.db.prepare(`
      INSERT INTO conversations (
        id, awb, ndr_id, brand, reason_code, attempt_no, language, status,
        takeover_active, takeover_agent, reminder_count, opt_out, tms_api_key, tms_base_url,
        tms_write_status, tms_payment_link, last_idempotency_key, outcome_action,
        pending_outcome_json, draft_address_json, draft_slot_json, ndr_payload_json,
        llm_calls, whatsapp_messages_sent, created_at, updated_at, resolved_at,
        first_outbound_at, last_customer_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        language = excluded.language,
        status = excluded.status,
        takeover_active = excluded.takeover_active,
        takeover_agent = excluded.takeover_agent,
        reminder_count = excluded.reminder_count,
        opt_out = excluded.opt_out,
        tms_api_key = excluded.tms_api_key,
        tms_base_url = excluded.tms_base_url,
        tms_write_status = excluded.tms_write_status,
        tms_payment_link = excluded.tms_payment_link,
        last_idempotency_key = excluded.last_idempotency_key,
        outcome_action = excluded.outcome_action,
        pending_outcome_json = excluded.pending_outcome_json,
        draft_address_json = excluded.draft_address_json,
        draft_slot_json = excluded.draft_slot_json,
        ndr_payload_json = excluded.ndr_payload_json,
        llm_calls = excluded.llm_calls,
        whatsapp_messages_sent = excluded.whatsapp_messages_sent,
        updated_at = excluded.updated_at,
        resolved_at = excluded.resolved_at,
        first_outbound_at = excluded.first_outbound_at,
        last_customer_at = excluded.last_customer_at
    `);
    stmt.run(
      conv.id,
      conv.awb,
      conv.ndr_id,
      conv.brand,
      conv.reason_code,
      conv.attempt_no,
      conv.language,
      conv.status,
      conv.takeover_active ? 1 : 0,
      conv.takeover_agent,
      conv.reminder_count,
      conv.opt_out ? 1 : 0,
      conv.tms_api_key,
      conv.tms_base_url,
      conv.tms_write_status,
      conv.tms_payment_link,
      conv.last_idempotency_key,
      conv.outcome_action,
      conv.pending_outcome ? JSON.stringify(conv.pending_outcome) : null,
      JSON.stringify(conv.draft_address || {}),
      JSON.stringify(conv.draft_slot || {}),
      JSON.stringify(conv.ndr_payload),
      conv.llm_calls,
      conv.whatsapp_messages_sent,
      conv.created_at,
      conv.updated_at,
      conv.resolved_at,
      conv.first_outbound_at,
      conv.last_customer_at,
    );
  }

  getConversation(id: string): ConversationState | null {
    const row = this.db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.rowToConversation(row) : null;
  }

  getConversationByAwb(awb: string): ConversationState | null {
    const row = this.db
      .prepare('SELECT * FROM conversations WHERE awb = ? ORDER BY created_at DESC LIMIT 1')
      .get(awb) as Record<string, unknown> | undefined;
    return row ? this.rowToConversation(row) : null;
  }

  listConversations(filters?: {
    status?: string;
    reason?: string;
    brand?: string;
    language?: string;
    search?: string;
    attempt?: number;
  }): ConversationState[] {
    const clauses: string[] = [];
    const params: (string | number)[] = [];
    if (filters?.status && filters.status !== 'all') {
      clauses.push('status = ?');
      params.push(filters.status);
    }
    if (filters?.reason && filters.reason !== 'all') {
      clauses.push('reason_code = ?');
      params.push(filters.reason);
    }
    if (filters?.brand && filters.brand !== 'all') {
      clauses.push('brand = ?');
      params.push(filters.brand);
    }
    if (filters?.language && filters.language !== 'all') {
      clauses.push('language = ?');
      params.push(filters.language);
    }
    if (filters?.attempt) {
      clauses.push('attempt_no = ?');
      params.push(filters.attempt);
    }
    if (filters?.search?.trim()) {
      const q = `%${filters.search.trim().toLowerCase()}%`;
      clauses.push('(LOWER(awb) LIKE ? OR LOWER(brand) LIKE ? OR LOWER(ndr_payload_json) LIKE ?)');
      params.push(q, q, q);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db
      .prepare(`SELECT * FROM conversations ${where} ORDER BY attempt_no DESC, updated_at DESC LIMIT 300`)
      .all(...params) as Record<string, unknown>[];
    return rows.map((r) => this.rowToConversation(r));
  }

  addMessage(msg: Omit<ChatMessage, 'id' | 'created_at'> & { id?: string; created_at?: string }): ChatMessage {
    const full: ChatMessage = {
      id: msg.id || `msg_${crypto.randomUUID().slice(0, 12)}`,
      conversation_id: msg.conversation_id,
      sender: msg.sender,
      text: msg.text,
      masked_text: msg.masked_text,
      language: msg.language,
      tag: msg.tag,
      created_at: msg.created_at || new Date().toISOString(),
    };
    this.db
      .prepare(
        'INSERT INTO messages (id, conversation_id, sender, text, masked_text, language, tag, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(full.id, full.conversation_id, full.sender, full.text, full.masked_text, full.language, full.tag ?? null, full.created_at);
    return full;
  }

  getMessages(conversationId: string): ChatMessage[] {
    const rows = this.db
      .prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC')
      .all(conversationId) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      conversation_id: String(r.conversation_id),
      sender: r.sender as ChatMessage['sender'],
      text: String(r.text),
      masked_text: String(r.masked_text),
      language: r.language as Language,
      tag: r.tag ? String(r.tag) : undefined,
      created_at: String(r.created_at),
    }));
  }

  addTimelineEvent(ev: Omit<TimelineEvent, 'id' | 'created_at'> & { created_at?: string }): TimelineEvent {
    const full: TimelineEvent = {
      id: `evt_${crypto.randomUUID().slice(0, 12)}`,
      awb: ev.awb,
      conversation_id: ev.conversation_id,
      event_type: ev.event_type,
      actor: ev.actor,
      summary: ev.summary,
      metadata: ev.metadata || {},
      created_at: ev.created_at || new Date().toISOString(),
    };
    this.db
      .prepare(
        'INSERT INTO timeline_events (id, awb, conversation_id, event_type, actor, summary, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        full.id,
        full.awb,
        full.conversation_id,
        full.event_type,
        full.actor,
        full.summary,
        JSON.stringify(full.metadata),
        full.created_at,
      );
    return full;
  }

  getTimeline(awb: string): TimelineEvent[] {
    const rows = this.db
      .prepare('SELECT * FROM timeline_events WHERE awb = ? ORDER BY created_at ASC, rowid ASC')
      .all(awb) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      awb: String(r.awb),
      conversation_id: r.conversation_id ? String(r.conversation_id) : null,
      event_type: String(r.event_type),
      actor: r.actor as TimelineEvent['actor'],
      summary: String(r.summary),
      metadata: JSON.parse(String(r.metadata_json || '{}')),
      created_at: String(r.created_at),
    }));
  }

  getIdempotencyEntry(key: string): IdempotencyLedgerRow | null {
    const row = this.db.prepare('SELECT * FROM idempotency_ledger WHERE key = ?').get(key) as
      | Record<string, unknown>
      | undefined;
    if (!row) return null;
    return {
      key: String(row.key),
      awb: String(row.awb),
      action: String(row.action),
      payload_json: String(row.payload_json),
      status: row.status as IdempotencyLedgerRow['status'],
      response_json: row.response_json ? String(row.response_json) : null,
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
    };
  }

  upsertIdempotencyEntry(entry: IdempotencyLedgerRow): void {
    this.db
      .prepare(`
        INSERT INTO idempotency_ledger (key, awb, action, payload_json, status, response_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET
          status = excluded.status,
          response_json = excluded.response_json,
          updated_at = excluded.updated_at
      `)
      .run(
        entry.key,
        entry.awb,
        entry.action,
        entry.payload_json,
        entry.status,
        entry.response_json,
        entry.created_at,
        entry.updated_at,
      );
  }

  listBrands(): BrandConfig[] {
    const rows = this.db.prepare('SELECT * FROM brand_configs ORDER BY brand ASC').all() as Record<string, unknown>[];
    return rows.map((r) => ({
      brand: String(r.brand),
      tone: r.tone as BrandConfig['tone'],
      allowed_actions: JSON.parse(String(r.allowed_actions_json)),
      languages: JSON.parse(String(r.languages_json)),
      support_phone: String(r.support_phone),
      auto_rto_on_second_refusal: Boolean(r.auto_rto_on_second_refusal),
      updated_at: String(r.updated_at),
    }));
  }

  getBrandConfig(brand: string): BrandConfig {
    const row = this.db.prepare('SELECT * FROM brand_configs WHERE LOWER(brand) = LOWER(?)').get(brand) as
      | Record<string, unknown>
      | undefined;
    if (!row) return fallbackBrandConfig(brand);
    return {
      brand: String(row.brand),
      tone: row.tone as BrandConfig['tone'],
      allowed_actions: JSON.parse(String(row.allowed_actions_json)),
      languages: JSON.parse(String(row.languages_json)),
      support_phone: String(row.support_phone),
      auto_rto_on_second_refusal: Boolean(row.auto_rto_on_second_refusal),
      updated_at: String(row.updated_at),
    };
  }

  upsertBrandConfig(cfg: BrandConfig): BrandConfig {
    const updated: BrandConfig = { ...cfg, updated_at: new Date().toISOString() };
    this.db
      .prepare(`
        INSERT INTO brand_configs
        (brand, tone, allowed_actions_json, languages_json, support_phone, auto_rto_on_second_refusal, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(brand) DO UPDATE SET
          tone = excluded.tone,
          allowed_actions_json = excluded.allowed_actions_json,
          languages_json = excluded.languages_json,
          support_phone = excluded.support_phone,
          auto_rto_on_second_refusal = excluded.auto_rto_on_second_refusal,
          updated_at = excluded.updated_at
      `)
      .run(
        updated.brand,
        updated.tone,
        JSON.stringify(updated.allowed_actions),
        JSON.stringify(updated.languages),
        updated.support_phone,
        updated.auto_rto_on_second_refusal ? 1 : 0,
        updated.updated_at,
      );
    return updated;
  }

  recordOptOut(phone: string, awb: string | null, reason: string): void {
    const normalized = phone.replace(/\D/g, '').slice(-10) || phone;
    this.db
      .prepare(
        'INSERT OR REPLACE INTO opt_outs (phone, awb, reason, created_at) VALUES (?, ?, ?, ?)',
      )
      .run(normalized, awb, reason, new Date().toISOString());
  }

  isOptedOut(phone: string): boolean {
    const normalized = phone.replace(/\D/g, '').slice(-10) || phone;
    const row = this.db.prepare('SELECT phone FROM opt_outs WHERE phone = ?').get(normalized);
    return Boolean(row);
  }

  addPromptAudit(entry: Omit<PromptAuditEntry, 'id' | 'created_at'>): PromptAuditEntry {
    const full: PromptAuditEntry = {
      id: `aud_${crypto.randomUUID().slice(0, 12)}`,
      ...entry,
      created_at: new Date().toISOString(),
    };
    this.db
      .prepare(
        'INSERT INTO prompt_audits (id, conversation_id, provider, masked_prompt, pii_redactions_json, response_preview, cost_inr, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        full.id,
        full.conversation_id,
        full.provider,
        full.masked_prompt,
        JSON.stringify(full.pii_redactions),
        full.response_preview,
        full.cost_inr,
        full.created_at,
      );
    return full;
  }

  getPromptAudits(conversationId?: string): PromptAuditEntry[] {
    const rows = (
      conversationId
        ? this.db
            .prepare('SELECT * FROM prompt_audits WHERE conversation_id = ? ORDER BY created_at DESC LIMIT 50')
            .all(conversationId)
        : this.db.prepare('SELECT * FROM prompt_audits ORDER BY created_at DESC LIMIT 50').all()
    ) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      conversation_id: String(r.conversation_id),
      provider: String(r.provider),
      masked_prompt: String(r.masked_prompt),
      pii_redactions: JSON.parse(String(r.pii_redactions_json || '[]')),
      response_preview: String(r.response_preview),
      cost_inr: Number(r.cost_inr),
      created_at: String(r.created_at),
    }));
  }

  addVoiceCall(record: Omit<VoiceCallRecord, 'id' | 'created_at'>): VoiceCallRecord {
    const full: VoiceCallRecord = {
      id: `vc_${crypto.randomUUID().slice(0, 12)}`,
      ...record,
      created_at: new Date().toISOString(),
    };
    this.db
      .prepare(
        'INSERT INTO voice_calls (id, conversation_id, awb, status, script_lang, script_text, provider, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(full.id, full.conversation_id, full.awb, full.status, full.script_lang, full.script_text, full.provider, full.created_at);
    return full;
  }

  listVoiceCalls(conversationId?: string): VoiceCallRecord[] {
    const rows = (
      conversationId
        ? this.db
            .prepare('SELECT * FROM voice_calls WHERE conversation_id = ? ORDER BY created_at DESC')
            .all(conversationId)
        : this.db.prepare('SELECT * FROM voice_calls ORDER BY created_at DESC LIMIT 50').all()
    ) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      conversation_id: String(r.conversation_id),
      awb: String(r.awb),
      status: r.status as VoiceCallRecord['status'],
      script_lang: r.script_lang as Language,
      script_text: String(r.script_text),
      provider: r.provider as VoiceCallRecord['provider'],
      created_at: String(r.created_at),
    }));
  }

  getMetrics(): OpsMetrics {
    const convs = this.listConversations();
    const total = convs.length;
    const contacted = convs.filter((c) => Boolean(c.first_outbound_at)).length;
    const rescued = convs.filter((c) => c.status === 'resolved_rescued').length;
    const rtoConfirmed = convs.filter((c) => c.status === 'resolved_rto').length;
    const escalated = convs.filter((c) => c.status === 'escalated_human').length;
    const optedOut = convs.filter((c) => c.status === 'opted_out').length;
    const closedPolite = convs.filter((c) => c.status === 'closed_polite').length;
    const resolved = rescued + rtoConfirmed + optedOut + closedPolite;
    const awaiting = convs.filter((c) =>
      ['active', 'awaiting_confirmation', 'reminder_sent'].includes(c.status),
    ).length;

    const resolveMins = convs
      .filter((c) => c.resolved_at && c.first_outbound_at)
      .map((c) => Math.max(0.2, (Date.parse(c.resolved_at!) - Date.parse(c.first_outbound_at!)) / 60_000))
      .sort((a, b) => a - b);
    const medianResolve =
      resolveMins.length === 0
        ? null
        : resolveMins.length % 2 === 1
          ? resolveMins[Math.floor(resolveMins.length / 2)]
          : (resolveMins[resolveMins.length / 2 - 1] + resolveMins[resolveMins.length / 2]) / 2;

    const totalCost = convs.reduce((sum, c) => {
      const utilityMsgs = Math.min(1, c.whatsapp_messages_sent) + (c.reminder_count > 0 ? 1 : 0);
      const replyMsgs = Math.max(0, c.whatsapp_messages_sent - utilityMsgs);
      return (
        sum +
        utilityMsgs * config.whatsappUtilityCostInr +
        replyMsgs * config.whatsappReplyCostInr +
        c.llm_calls * config.llmEstCallCostInr
      );
    }, 0);

    const attempt2 = convs.filter((c) => c.attempt_no >= 2).length;
    const resolvedActionable = rescued + rtoConfirmed;

    return {
      total_conversations: total,
      contacted,
      resolved,
      rescued,
      rto_confirmed: rtoConfirmed,
      escalated_human: escalated,
      opted_out: optedOut,
      closed_polite: closedPolite,
      awaiting_reply: awaiting,
      rescued_pct: resolvedActionable > 0 ? Math.round((rescued / resolvedActionable) * 1000) / 10 : 0,
      median_resolve_minutes: medianResolve !== null ? Math.round(medianResolve * 10) / 10 : null,
      estimated_rto_saved_inr: rescued * config.avgRtoCostInr,
      total_automation_cost_inr: Math.round(totalCost * 100) / 100,
      cost_per_rescued_inr: rescued > 0 ? Math.round((totalCost / rescued) * 100) / 100 : 0,
      attempt2_share_pct: total > 0 ? Math.round((attempt2 / total) * 1000) / 10 : 0,
    };
  }

  close() {
    this.db.close();
  }
}
