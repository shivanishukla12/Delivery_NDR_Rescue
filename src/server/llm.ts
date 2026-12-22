import { config } from './config.js';
import { enforceNoPromiseGuardrail, maskPii } from './safety.js';
import type { AppStore } from './store.js';
import type { DeliverySlot, Language, NdrEvent } from './types.js';

export interface LlmInterpretation {
  intent: 'reattempt' | 'address_update' | 'prepaid' | 'rto' | 'redirect' | 'no_promise' | 'clarify';
  day_offset?: number;
  slot?: DeliverySlot;
  line1?: string;
  landmark?: string;
  pincode?: string;
  reply?: string;
  provider: string;
}

/**
 * Optional LLM fallback strictly for ambiguous customer turns.
 * Every prompt passes through maskPii() BEFORE leaving the server, and every reply
 * passes through enforceNoPromiseGuardrail(). Audits are persisted for ops review.
 */
export async function interpretWithLlmFallback(params: {
  conversationId: string;
  customerText: string;
  language: Language;
  ndr: NdrEvent;
  store?: AppStore;
}): Promise<LlmInterpretation | null> {
  const hasOpenAi = Boolean(config.openAiApiKey);
  const hasGemini = Boolean(config.geminiApiKey);
  if (!hasOpenAi && !hasGemini) return null;

  const { masked, redactions } = maskPii(params.customerText, {
    customerName: params.ndr.customer.name,
    phone: params.ndr.customer.phone,
    addressLine1: params.ndr.address.line1,
    pincode: params.ndr.address.pincode,
  });

  const systemPrompt = [
    'You are an NDR delivery rescue assistant for Dellivery in India.',
    'Classify the customer message into JSON with keys: intent (reattempt|address_update|prepaid|rto|redirect|no_promise|clarify), day_offset (0-3), slot (morning|afternoon|evening), reply (short polite reply in the requested language).',
    'Hard rules: NEVER promise refunds, discounts, cashback, or free delivery. Never schedule Sundays. Keep replies concise (1-2 sentences).',
  ].join(' ');

  const userPrompt = JSON.stringify({
    brand: params.ndr.brand,
    reason_code: params.ndr.reason_code,
    language: params.language,
    payment_mode: params.ndr.payment_mode,
    customer_message_masked: masked,
  });

  try {
    let rawContent = '';
    let provider = 'none';

    if (hasOpenAi) {
      provider = `openai:${config.openAiModel}`;
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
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
      if (!res.ok) return null;
      const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      rawContent = data.choices?.[0]?.message?.content || '';
    } else if (hasGemini) {
      provider = `gemini:${config.geminiModel}`;
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.geminiModel)}:generateContent?key=${encodeURIComponent(config.geminiApiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
        }),
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      rawContent = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
    }

    if (!rawContent) return null;
    const parsed = JSON.parse(rawContent) as Partial<LlmInterpretation>;
    const safeReply = parsed.reply
      ? enforceNoPromiseGuardrail(parsed.reply, params.language).text
      : undefined;

    params.store?.addPromptAudit({
      conversation_id: params.conversationId,
      provider,
      masked_prompt: userPrompt,
      pii_redactions: redactions,
      response_preview: (safeReply || JSON.stringify(parsed)).slice(0, 240),
      cost_inr: config.llmEstCallCostInr,
    });

    return {
      intent: parsed.intent || 'clarify',
      day_offset: typeof parsed.day_offset === 'number' ? parsed.day_offset : undefined,
      slot: parsed.slot,
      reply: safeReply,
      provider,
    };
  } catch {
    return null;
  }
}
