import crypto from 'node:crypto';
import { config } from './config.js';
import { lookupLocalPincode } from './pincode.js';
import type { AppStore } from './store.js';
import type { DeliverySlot, NdrEvent, PincodeInfo } from './types.js';

export interface TmsWriteResult {
  ok: boolean;
  status: number;
  idempotency_key: string;
  deduplicated?: boolean;
  payment_link?: string;
  data?: Record<string, unknown>;
}

export interface TmsClientOptions {
  baseUrl?: string;
  apiKey?: string;
  rateLimitPerMin?: number;
  maxRetries?: number;
  baseDelayMs?: number;
  timeoutMs?: number;
  store?: AppStore;
  fetchImpl?: typeof fetch;
}

class SlidingWindowRateLimiter {
  private timestamps: number[] = [];

  constructor(private readonly maxPerMinute: number) {}

  async acquire(): Promise<void> {
    while (true) {
      const now = Date.now();
      this.timestamps = this.timestamps.filter((t) => now - t < 60_000);
      if (this.timestamps.length < this.maxPerMinute) {
        this.timestamps.push(now);
        return;
      }
      const oldest = this.timestamps[0];
      const waitMs = Math.max(50, 60_000 - (now - oldest) + 15);
      await sleep(waitMs);
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function canonicalJson(obj: unknown): string {
  if (obj === null || typeof obj !== 'object') return JSON.stringify(obj);
  if (Array.isArray(obj)) return `[${obj.map(canonicalJson).join(',')}]`;
  const rec = obj as Record<string, unknown>;
  const keys = Object.keys(rec).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(rec[k])}`).join(',')}}`;
}

export function buildIdempotencyKey(awb: string, action: string, payload: Record<string, unknown>): string {
  const hash = crypto
    .createHash('sha256')
    .update(`${awb.trim().toUpperCase()}|${action}|${canonicalJson(payload)}`)
    .digest('hex')
    .slice(0, 24);
  return `ndr_${awb}_${action}_${hash}`;
}

export class TmsClient {
  private readonly baseUrl: string;
  private readonly defaultApiKey: string;
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;
  private readonly timeoutMs: number;
  private readonly store?: AppStore;
  private readonly fetchImpl: typeof fetch;
  private readonly limiters = new Map<string, SlidingWindowRateLimiter>();
  private readonly rateLimitPerMin: number;

  constructor(opts: TmsClientOptions = {}) {
    this.baseUrl = (opts.baseUrl || config.tmsBaseUrl).replace(/\/+$/, '');
    this.defaultApiKey = opts.apiKey || config.tmsApiKey;
    this.rateLimitPerMin = opts.rateLimitPerMin ?? config.tmsRateLimitPerMin;
    this.maxRetries = opts.maxRetries ?? config.tmsMaxRetries;
    this.baseDelayMs = opts.baseDelayMs ?? 120;
    this.timeoutMs = opts.timeoutMs ?? 6000;
    this.store = opts.store;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  private getLimiter(apiKey: string): SlidingWindowRateLimiter {
    let limiter = this.limiters.get(apiKey);
    if (!limiter) {
      limiter = new SlidingWindowRateLimiter(this.rateLimitPerMin);
      this.limiters.set(apiKey, limiter);
    }
    return limiter;
  }

  private async requestJson<T>(
    method: string,
    path: string,
    opts: {
      apiKey?: string;
      baseUrl?: string;
      body?: Record<string, unknown>;
      idempotencyKey?: string;
      awb?: string;
      conversationId?: string | null;
    } = {},
  ): Promise<{ status: number; data: T; attempts: number }> {
    const apiKey = opts.apiKey || this.defaultApiKey;
    const baseUrl = (opts.baseUrl || this.baseUrl).replace(/\/+$/, '');
    const limiter = this.getLimiter(apiKey);
    let lastError: unknown;

    for (let attempt = 1; attempt <= this.maxRetries + 1; attempt++) {
      await limiter.acquire();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      const headers: Record<string, string> = {
        Accept: 'application/json',
        'X-API-Key': apiKey,
        Authorization: `Bearer ${apiKey}`,
      };
      if (opts.body !== undefined) {
        headers['Content-Type'] = 'application/json';
      }
      if (opts.idempotencyKey) {
        headers['Idempotency-Key'] = opts.idempotencyKey;
      }

      try {
        const res = await this.fetchImpl(`${baseUrl}${path}`, {
          method,
          headers,
          body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
          signal: controller.signal,
        });
        clearTimeout(timer);

        if (res.status === 429 || res.status >= 500) {
          const retryAfter = Number(res.headers.get('retry-after') || '0');
          if (attempt <= this.maxRetries) {
            const backoff = retryAfter > 0
              ? retryAfter * 1000
              : this.baseDelayMs * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 60);
            if (this.store && opts.awb) {
              this.store.addTimelineEvent({
                awb: opts.awb,
                conversation_id: opts.conversationId ?? null,
                event_type: 'tms_retry',
                actor: 'tms',
                summary: `TMS returned HTTP ${res.status} on ${method} ${path} (attempt ${attempt}); retrying in ${backoff}ms with same Idempotency-Key.`,
                metadata: { status: res.status, attempt, backoff_ms: backoff, idempotency_key: opts.idempotencyKey },
              });
            }
            await sleep(backoff);
            continue;
          }
          const errText = await res.text().catch(() => '');
          throw new Error(`TMS HTTP ${res.status} after ${attempt} attempts: ${errText}`);
        }

        const text = await res.text();
        const data = (text ? JSON.parse(text) : {}) as T;
        if (!res.ok) {
          throw new Error(`TMS HTTP ${res.status} on ${method} ${path}: ${text}`);
        }
        return { status: res.status, data, attempts: attempt };
      } catch (err) {
        clearTimeout(timer);
        lastError = err;
        const message = err instanceof Error ? err.message : String(err);
        const isClient4xx = /^TMS HTTP 4\d\d/.test(message) && !/^TMS HTTP 429/.test(message);
        if (isClient4xx || attempt > this.maxRetries) {
          throw err;
        }
        const backoff = this.baseDelayMs * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 60);
        if (this.store && opts.awb) {
          this.store.addTimelineEvent({
            awb: opts.awb,
            conversation_id: opts.conversationId ?? null,
            event_type: 'tms_retry',
            actor: 'tms',
            summary: `TMS response dropped/failed on ${method} ${path} (attempt ${attempt}); retrying safely with Idempotency-Key.`,
            metadata: { error: message.slice(0, 140), attempt, backoff_ms: backoff, idempotency_key: opts.idempotencyKey },
          });
        }
        await sleep(backoff);
      }
    }

    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  /**
   * Lists open NDR events using the live sandbox contract:
   * GET /v1/ndr?status=open&page=1&per_page=50
   * Respects explicit `next_page: null` to stop pagination cleanly.
   */
  async listAllNdrs(opts?: {
    apiKey?: string;
    baseUrl?: string;
    pageSize?: number;
    maxPages?: number;
    status?: string;
  }): Promise<NdrEvent[]> {
    const pageSize = opts?.pageSize ?? 50;
    const maxPages = opts?.maxPages ?? 50;
    const status = opts?.status ?? 'open';
    const results: NdrEvent[] = [];

    for (let page = 1; page <= maxPages; page++) {
      const { data } = await this.requestJson<Record<string, unknown>>(
        'GET',
        `/v1/ndr?status=${encodeURIComponent(status)}&page=${page}&per_page=${pageSize}`,
        { apiKey: opts?.apiKey, baseUrl: opts?.baseUrl },
      );

      const batch = (data.items || data.data || data.ndrs || data.results || []) as NdrEvent[];
      if (!Array.isArray(batch) || batch.length === 0) break;
      results.push(...batch);

      if ('next_page' in data && data.next_page === null) {
        break;
      }

      const hasMore =
        Boolean(data.next_page) ||
        Boolean(data.has_more) ||
        (typeof data.total === 'number' && results.length < data.total) ||
        batch.length === pageSize;
      if (!hasMore) break;
    }

    return results;
  }

  getBaseUrl(): string {
    return this.baseUrl;
  }

  async getNdrByAwb(awb: string, apiKey?: string, baseUrl?: string): Promise<NdrEvent | null> {
    try {
      const { data } = await this.requestJson<Record<string, unknown>>(
        'GET',
        `/v1/ndr?awb=${encodeURIComponent(awb)}`,
        { apiKey, baseUrl, awb },
      );
      if (data && (data as unknown as NdrEvent).awb) {
        return data as unknown as NdrEvent;
      }
      if (data.ndr && typeof data.ndr === 'object') {
        return data.ndr as NdrEvent;
      }
      if (Array.isArray(data.items) && data.items.length > 0) {
        const items = data.items as NdrEvent[];
        return items.find((n) => n.awb === awb || n.ndr_id === awb) || items[0];
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/^TMS HTTP 404\b/.test(msg)) {
        return null;
      }
      // Fallback: search paginated feed if single-item query isn't supported
    }

    const all = await this.listAllNdrs({ apiKey, baseUrl, maxPages: 40 });
    return all.find((n) => n.awb === awb || n.ndr_id === awb) || null;
  }

  async checkPincode(
    pincode: string,
    apiKey?: string,
    awb?: string,
    conversationId?: string | null,
    baseUrl?: string,
  ): Promise<PincodeInfo> {
    const local = lookupLocalPincode(pincode);
    if (local.source === 'format_check' && !local.serviceable) {
      return local;
    }
    try {
      const { data } = await this.requestJson<Record<string, unknown>>(
        'GET',
        `/v1/pincodes/${encodeURIComponent(local.pincode)}`,
        { apiKey, baseUrl, awb, conversationId },
      );
      const serviceable = Boolean(data.serviceable ?? data.is_serviceable ?? data.available);
      return {
        pincode: local.pincode,
        serviceable,
        city: data.city ? String(data.city) : local.city,
        state: data.state ? String(data.state) : local.state,
        hub: data.hub ? String(data.hub) : local.hub,
        cod_allowed: data.cod_allowed !== undefined ? Boolean(data.cod_allowed) : serviceable,
        source: 'tms',
        reason: serviceable ? undefined : String(data.reason || 'Pincode is not serviceable by Dellivery.'),
      };
    } catch {
      return local;
    }
  }

  private async executeIdempotentWrite(
    awb: string,
    action: string,
    path: string,
    payload: Record<string, unknown>,
    opts?: { apiKey?: string; baseUrl?: string; conversationId?: string | null },
  ): Promise<TmsWriteResult> {
    const key = buildIdempotencyKey(awb, action, payload);
    const now = new Date().toISOString();

    if (this.store) {
      const existing = this.store.getIdempotencyEntry(key);
      if (existing && existing.status === 'succeeded') {
        const parsed = existing.response_json ? (JSON.parse(existing.response_json) as Record<string, unknown>) : {};
        this.store.addTimelineEvent({
          awb,
          conversation_id: opts?.conversationId ?? null,
          event_type: 'tms_write_deduplicated',
          actor: 'tms',
          summary: `Skipped duplicate ${action} write; already succeeded under Idempotency-Key ${key}.`,
          metadata: { idempotency_key: key, action },
        });
        return {
          ok: true,
          status: 200,
          idempotency_key: key,
          deduplicated: true,
          payment_link: parsed.payment_link ? String(parsed.payment_link) : undefined,
          data: parsed,
        };
      }

      this.store.upsertIdempotencyEntry({
        key,
        awb,
        action,
        payload_json: JSON.stringify(payload),
        status: 'in_flight',
        response_json: null,
        created_at: existing?.created_at || now,
        updated_at: now,
      });

      this.store.addTimelineEvent({
        awb,
        conversation_id: opts?.conversationId ?? null,
        event_type: 'tms_write_started',
        actor: 'tms',
        summary: `Sending ${action} write to TMS with Idempotency-Key ${key}.`,
        metadata: { idempotency_key: key, path, payload },
      });
    }

    try {
      const { status, data, attempts } = await this.requestJson<Record<string, unknown>>('POST', path, {
        apiKey: opts?.apiKey,
        baseUrl: opts?.baseUrl,
        body: payload,
        idempotencyKey: key,
        awb,
        conversationId: opts?.conversationId,
      });

      if (this.store) {
        this.store.upsertIdempotencyEntry({
          key,
          awb,
          action,
          payload_json: JSON.stringify(payload),
          status: 'succeeded',
          response_json: JSON.stringify(data),
          created_at: now,
          updated_at: new Date().toISOString(),
        });

        this.store.addTimelineEvent({
          awb,
          conversation_id: opts?.conversationId ?? null,
          event_type: 'tms_write_succeeded',
          actor: 'tms',
          summary: `TMS confirmed ${action} (HTTP ${status}, ${attempts} attempt${attempts > 1 ? 's' : ''}).`,
          metadata: {
            idempotency_key: key,
            attempts,
            deduplicated: Boolean(data.deduplicated),
            payment_link: data.payment_link,
          },
        });
      }

      return {
        ok: true,
        status,
        idempotency_key: key,
        deduplicated: Boolean(data.deduplicated),
        payment_link: data.payment_link ? String(data.payment_link) : undefined,
        data,
      };
    } catch (err) {
      if (this.store) {
        this.store.upsertIdempotencyEntry({
          key,
          awb,
          action,
          payload_json: JSON.stringify(payload),
          status: 'failed',
          response_json: JSON.stringify({ error: err instanceof Error ? err.message : String(err) }),
          created_at: now,
          updated_at: new Date().toISOString(),
        });
        this.store.addTimelineEvent({
          awb,
          conversation_id: opts?.conversationId ?? null,
          event_type: 'tms_write_failed',
          actor: 'tms',
          summary: `TMS ${action} write failed after retries.`,
          metadata: { idempotency_key: key, error: err instanceof Error ? err.message : String(err) },
        });
      }
      throw err;
    }
  }

  async scheduleReattempt(
    awb: string,
    payload: { date: string; slot: DeliverySlot; reason?: string },
    opts?: { apiKey?: string; baseUrl?: string; conversationId?: string | null },
  ): Promise<TmsWriteResult> {
    return this.executeIdempotentWrite(
      awb,
      'reattempt',
      `/v1/shipments/${encodeURIComponent(awb)}/reattempt`,
      { date: payload.date, slot: payload.slot, note: payload.reason || 'Customer confirmed via WhatsApp' },
      opts,
    );
  }

  async updateAddress(
    awb: string,
    payload: { line1: string; landmark: string; pincode: string; city?: string },
    opts?: { apiKey?: string; baseUrl?: string; conversationId?: string | null },
  ): Promise<TmsWriteResult> {
    return this.executeIdempotentWrite(
      awb,
      'address_update',
      `/v1/shipments/${encodeURIComponent(awb)}/address`,
      { line1: payload.line1, landmark: payload.landmark, pincode: payload.pincode, city: payload.city || '' },
      opts,
    );
  }

  async switchToPrepaid(
    awb: string,
    _amount?: number,
    opts?: { apiKey?: string; baseUrl?: string; conversationId?: string | null },
  ): Promise<TmsWriteResult> {
    return this.executeIdempotentWrite(
      awb,
      'prepaid',
      `/v1/shipments/${encodeURIComponent(awb)}/payment-mode`,
      { mode: 'prepaid' },
      opts,
    );
  }

  async confirmRto(
    awb: string,
    reason: string,
    opts?: { apiKey?: string; baseUrl?: string; conversationId?: string | null },
  ): Promise<TmsWriteResult> {
    return this.executeIdempotentWrite(
      awb,
      'rto',
      `/v1/shipments/${encodeURIComponent(awb)}/rto`,
      { reason },
      opts,
    );
  }

  async recordOptOut(
    awb: string,
    _phoneHash?: string,
    opts?: { apiKey?: string; baseUrl?: string; conversationId?: string | null },
  ): Promise<TmsWriteResult> {
    return this.executeIdempotentWrite(
      awb,
      'opt_out',
      `/v1/shipments/${encodeURIComponent(awb)}/opt-out`,
      {},
      opts,
    );
  }
}
