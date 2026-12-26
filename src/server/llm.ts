import { config } from './config.js';
import { enforceNoPromiseGuardrail, maskPii } from './safety.js';
import type { AppStore } from './store.js';
import type { DeliverySlot, Language, NdrEvent } from './types.js';

export type LlmIntent =
  | 'reattempt'
  | 'address_update'
  | 'prepaid'
  | 'rto'
  | 'redirect'
  | 'no_promise'
  | 'clarify';

export interface LlmInterpretation {
  intent: LlmIntent;
  day_offset?: number;
  slot?: DeliverySlot;
  line1?: string;
  landmark?: string;
  pincode?: string;
  reply?: string;
  provider: string;
}

const ALLOWED_INTENTS = new Set<LlmIntent>([
  'reattempt',
  'address_update',
  'prepaid',
  'rto',
  'redirect',
  'no_promise',
  'clarify',
]);

const ALLOWED_SLOTS = new Set<DeliverySlot>(['morning', 'afternoon', 'evening']);
const PII_PLACEHOLDER_RE = /\[(?:ADDRESS|PHONE|PINCODE|EMAIL|CUSTOMER)\]/i;

function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

function redactSecrets(message: string): string {
  let out = message;
  for (const secret of [config.openAiApiKey, config.geminiApiKey]) {
    if (secret) {
      out = out.split(secret).join('[REDACTED_API_KEY]');
    }
  }
  return out.replace(/(?:sk-[a-zA-Z0-9_-]{8,}|AIza[a-zA-Z0-9_-]{8,})/g, '[REDACTED_API_KEY]');
}

function cleanExtractedString(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  if (!trimmed || PII_PLACEHOLDER_RE.test(trimmed)) return undefined;
  return trimmed;
}

function parseAndValidateLlmJson(rawContent: string, language: Language, provider: string): LlmInterpretation {
  const cleaned = stripCodeFences(rawContent);
  const parsed = JSON.parse(cleaned) as Record<string, unknown>;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('LLM returned non-object JSON payload');
  }

  const rawIntent = typeof parsed.intent === 'string' ? parsed.intent.trim() : '';
  const intent: LlmIntent = ALLOWED_INTENTS.has(rawIntent as LlmIntent) ? (rawIntent as LlmIntent) : 'clarify';

  let day_offset: number | undefined;
  if (typeof parsed.day_offset === 'number' && Number.isFinite(parsed.day_offset)) {
    day_offset = Math.max(0, Math.min(3, Math.round(parsed.day_offset)));
  }

  const rawSlot = typeof parsed.slot === 'string' ? parsed.slot.trim().toLowerCase() : '';
  const slot: DeliverySlot | undefined = ALLOWED_SLOTS.has(rawSlot as DeliverySlot)
    ? (rawSlot as DeliverySlot)
    : undefined;

  const line1 = cleanExtractedString(parsed.line1);
  const landmark = cleanExtractedString(parsed.landmark);
  const pincode = cleanExtractedString(parsed.pincode);

  const rawReply = typeof parsed.reply === 'string' ? parsed.reply.trim() : '';
  const reply = rawReply ? enforceNoPromiseGuardrail(rawReply, language).text : undefined;

  return {
    intent,
    day_offset,
    slot,
    line1,
    landmark,
    pincode,
    reply,
    provider,
  };
}

/**
 * Optional LLM fallback strictly for ambiguous customer turns.
 * Every prompt passes through maskPii() BEFORE leaving the server, and every reply
 * passes through enforceNoPromiseGuardrail(). Supports OpenAI -> Gemini failover.
 */
export async function interpretWithLlmFallback(params: {
  conversationId: string;
  customerText: string;
  language: Language;
  ndr: NdrEvent;
  store?: AppStore;
  fetchImpl?: typeof fetch;
}): Promise<LlmInterpretation | null> {
  const hasOpenAi = Boolean(config.openAiApiKey);
  const hasGemini = Boolean(config.geminiApiKey);
  if (!hasOpenAi && !hasGemini) return null;

  const fetchImpl = params.fetchImpl ?? fetch;

  const { masked, redactions } = maskPii(params.customerText, {
    customerName: params.ndr.customer.name,
    phone: params.ndr.customer.phone,
    addressLine1: params.ndr.address.line1,
    pincode: params.ndr.address.pincode,
  });

  const systemPrompt = [
    'You are an NDR delivery rescue assistant for Dellivery in India.',
    'Classify the customer message into JSON with keys: intent (reattempt|address_update|prepaid|rto|redirect|no_promise|clarify), day_offset (0-3), slot (morning|afternoon|evening), line1, landmark, pincode, reply (short polite reply in the requested language).',
    'Hard rules: NEVER promise refunds, discounts, cashback, or free delivery. Never schedule Sundays. Keep replies concise (1-2 sentences).',
  ].join(' ');

  const userPrompt = JSON.stringify({
    brand: params.ndr.brand,
    reason_code: params.ndr.reason_code,
    language: params.language,
    payment_mode: params.ndr.payment_mode,
    customer_message_masked: masked,
  });

  const recordFailure = (provider: string, err: unknown) => {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const safeMsg = redactSecrets(rawMsg).slice(0, 240);
    console.warn(`[llm] ${provider} failed for ${params.conversationId}: ${safeMsg}`);
    params.store?.addTimelineEvent({
      awb: params.ndr.awb,
      conversation_id: params.conversationId,
      event_type: 'llm_fallback_failed',
      actor: 'agent',
      summary: `LLM fallback (${provider}) failed: ${safeMsg}`,
      metadata: { provider, error: safeMsg },
    });
  };

  const providers: Array<'openai' | 'gemini'> = [];
  if (hasOpenAi) providers.push('openai');
  if (hasGemini) providers.push('gemini');

  for (const kind of providers) {
    const provider =
      kind === 'openai' ? `openai:${config.openAiModel}` : `gemini:${config.geminiModel}`;
    try {
      let rawContent = '';
      if (kind === 'openai') {
        const res = await fetchImpl('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${config.openAiApiKey}`,
          },
          body: JSON.stringify({
            model: config.openAiModel,
            temperature: 0.1,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ],
          }),
          signal: AbortSignal.timeout(6000),
        });
        if (!res.ok) {
          const errBody = await res.text().catch(() => '');
          throw new Error(`HTTP ${res.status}${errBody ? `: ${errBody.slice(0, 120)}` : ''}`);
        }
        const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
        rawContent = data.choices?.[0]?.message?.content || '';
      } else {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.geminiModel)}:generateContent`;
        const res = await fetchImpl(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': config.geminiApiKey,
          },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }] }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
          }),
          signal: AbortSignal.timeout(6000),
        });
        if (!res.ok) {
          const errBody = await res.text().catch(() => '');
          throw new Error(`HTTP ${res.status}${errBody ? `: ${errBody.slice(0, 120)}` : ''}`);
        }
        const data = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        rawContent = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
      }

      if (!rawContent || !rawContent.trim()) {
        throw new Error('Empty response body from LLM');
      }

      const validated = parseAndValidateLlmJson(rawContent, params.language, provider);

      params.store?.addPromptAudit({
        conversation_id: params.conversationId,
        provider,
        masked_prompt: userPrompt,
        pii_redactions: redactions,
        response_preview: (validated.reply || JSON.stringify(validated)).slice(0, 240),
        cost_inr: config.llmEstCallCostInr,
      });

      return validated;
    } catch (err) {
      recordFailure(provider, err);
    }
  }

  return null;
}
