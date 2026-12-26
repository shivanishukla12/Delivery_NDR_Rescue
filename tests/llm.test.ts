import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { NdrAgent } from '../src/server/agent.js';
import { config } from '../src/server/config.js';
import { interpretWithLlmFallback } from '../src/server/llm.js';
import { createMockTmsRouter } from '../src/server/mockTms.js';
import { noPromiseSafeReply } from '../src/server/safety.js';
import { AppStore } from '../src/server/store.js';
import { TmsClient } from '../src/server/tmsClient.js';
import type { NdrEvent } from '../src/server/types.js';

function makeNdr(overrides: Partial<NdrEvent> = {}): NdrEvent {
  return {
    ndr_id: 'NDR-LLM-1',
    awb: 'DLVLLM1001',
    brand: 'boAt',
    reason_code: 'ADDRESS_ISSUE',
    courier_remark: 'Incomplete address',
    attempt_no: 2,
    attempted_at: new Date().toISOString(),
    payment_mode: 'COD',
    cod_amount: 1299,
    customer: { name: 'Kavya Sharma', phone: '9876543210', preferred_language: 'en' },
    address: { line1: 'Flat 302, Shanti Apartments', city: 'Pune', pincode: '411021' },
    items: [{ sku: 'SKU-1', name: 'Airdopes 141', qty: 1 }],
    ...overrides,
  };
}

function withKeys<T>(keys: { openAi?: string; gemini?: string; geminiModel?: string }, fn: () => Promise<T>): Promise<T> {
  const prevOpenAi = config.openAiApiKey;
  const prevGemini = config.geminiApiKey;
  const prevModel = config.geminiModel;
  config.openAiApiKey = keys.openAi ?? '';
  config.geminiApiKey = keys.gemini ?? '';
  if (keys.geminiModel !== undefined) config.geminiModel = keys.geminiModel;
  return fn().finally(() => {
    config.openAiApiKey = prevOpenAi;
    config.geminiApiKey = prevGemini;
    config.geminiModel = prevModel;
  });
}

test('LLM fallback returns null in no-key mode without making network calls', async () => {
  await withKeys({ openAi: '', gemini: '' }, async () => {
    let called = false;
    const res = await interpretWithLlmFallback({
      conversationId: 'conv_none',
      customerText: 'ambiguous text',
      language: 'en',
      ndr: makeNdr(),
      fetchImpl: async () => {
        called = true;
        throw new Error('Should not be called');
      },
    });
    assert.equal(res, null);
    assert.equal(called, false);
  });
});

test('OpenAI path masks PII, strips code fences, blocks false promises, and persists prompt audit', async () => {
  const store = new AppStore(':memory:');
  try {
    await withKeys({ openAi: 'sk-test-openai-secret-1234', gemini: '' }, async () => {
      let sentBody = '';
      const res = await interpretWithLlmFallback({
        conversationId: 'conv_oai',
        customerText: 'Hi Kavya Sharma, call 9876543210 at Flat 302, Shanti Apartments, 411021',
        language: 'en',
        ndr: makeNdr(),
        store,
        fetchImpl: async (_url, init) => {
          sentBody = String(init?.body || '');
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content:
                      '```json\n{"intent":"no_promise","reply":"We will give you a 20% discount and instant refund!"}\n```',
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        },
      });

      assert.ok(res);
      assert.equal(res.intent, 'no_promise');
      assert.equal(res.reply, noPromiseSafeReply('en'));
      assert.equal(/20%|instant refund/i.test(res.reply || ''), false);
      assert.equal(sentBody.includes('9876543210'), false);
      assert.equal(sentBody.includes('Kavya Sharma'), false);
      assert.equal(sentBody.includes('411021'), false);

      const audits = store.getPromptAudits('conv_oai');
      assert.equal(audits.length, 1);
      assert.equal(audits[0].masked_prompt.includes('9876543210'), false);
      assert.ok(audits[0].pii_redactions.includes('phone'));
    });
  } finally {
    store.close();
  }
});

test('Gemini path sends API key in x-goog-api-key header (never URL query) and defaults to gemini-3.1-flash-lite', async () => {
  await withKeys({ openAi: '', gemini: 'AIzaTestGeminiHeaderSecret99', geminiModel: 'gemini-3.1-flash-lite' }, async () => {
    let seenUrl = '';
    let seenHeaderKey = '';
    const res = await interpretWithLlmFallback({
      conversationId: 'conv_gem',
      customerText: 'out of station till day after',
      language: 'en',
      ndr: makeNdr(),
      fetchImpl: async (input, init) => {
        seenUrl = String(input);
        const h = new Headers(init?.headers);
        seenHeaderKey = h.get('x-goog-api-key') || '';
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify({ intent: 'reattempt', day_offset: 2 }) }] } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    assert.ok(res);
    assert.equal(res.intent, 'reattempt');
    assert.equal(res.day_offset, 2);
    assert.equal(seenUrl.includes('gemini-3.1-flash-lite'), true);
    assert.equal(seenUrl.includes('?key='), false);
    assert.equal(seenHeaderKey, 'AIzaTestGeminiHeaderSecret99');
  });
});

test('OpenAI -> Gemini failover logs redacted llm_fallback_failed event and succeeds on Gemini', async () => {
  const store = new AppStore(':memory:');
  try {
    await withKeys(
      { openAi: 'sk-fail-secret-999999', gemini: 'AIzaBackupGeminiSecret888', geminiModel: 'gemini-3.1-flash-lite' },
      async () => {
        const calls: string[] = [];
        const res = await interpretWithLlmFallback({
          conversationId: 'conv_failover',
          customerText: 'please send later',
          language: 'en',
          ndr: makeNdr(),
          store,
          fetchImpl: async (input) => {
            const url = String(input);
            calls.push(url);
            if (url.includes('openai.com')) {
              return new Response('Upstream error sk-fail-secret-999999', { status: 500 });
            }
            return new Response(
              JSON.stringify({
                candidates: [{ content: { parts: [{ text: JSON.stringify({ intent: 'reattempt', slot: 'evening' }) }] } }],
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          },
        });

        assert.equal(calls.length, 2);
        assert.ok(res);
        assert.equal(res.intent, 'reattempt');
        assert.equal(res.slot, 'evening');
        assert.match(res.provider, /^gemini:/);

        const tl = store.getTimeline('DLVLLM1001');
        const failEv = tl.find((e) => e.event_type === 'llm_fallback_failed');
        assert.ok(failEv);
        assert.equal(failEv.summary.includes('sk-fail-secret-999999'), false);
        assert.match(failEv.summary, /\[REDACTED_API_KEY\]/);
      },
    );
  } finally {
    store.close();
  }
});

test('LLM output sanitizer rejects malformed JSON, clamps day_offset, validates enums, and drops PII placeholders', async () => {
  const store = new AppStore(':memory:');
  try {
    await withKeys({ openAi: 'sk-sanitize-test', gemini: '' }, async () => {
      // 1. Malformed JSON returns null and records llm_fallback_failed
      const bad = await interpretWithLlmFallback({
        conversationId: 'conv_bad',
        customerText: 'hello',
        language: 'en',
        ndr: makeNdr(),
        store,
        fetchImpl: async () =>
          new Response(JSON.stringify({ choices: [{ message: { content: '{not json' } }] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
      });
      assert.equal(bad, null);
      assert.ok(store.getTimeline('DLVLLM1001').some((e) => e.event_type === 'llm_fallback_failed'));

      // 2. Unknown intent -> clarify, invalid slot -> undefined, day_offset clamped 0..3, placeholders dropped
      const sanitized = await interpretWithLlmFallback({
        conversationId: 'conv_san',
        customerText: 'update details',
        language: 'en',
        ndr: makeNdr(),
        store,
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      intent: 'give_free_money',
                      day_offset: 99,
                      slot: 'midnight',
                      line1: '[ADDRESS]',
                      landmark: 'Near Metro',
                      pincode: '[PINCODE]',
                    }),
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      });
      assert.ok(sanitized);
      assert.equal(sanitized.intent, 'clarify');
      assert.equal(sanitized.day_offset, 3);
      assert.equal(sanitized.slot, undefined);
      assert.equal(sanitized.line1, undefined);
      assert.equal(sanitized.pincode, undefined);
      assert.equal(sanitized.landmark, 'Near Metro');
    });
  } finally {
    store.close();
  }
});

test('NdrAgent routes ADDRESS_ISSUE non-address turn to Gemini and enforces brand policies, partial reattempt, and clarify fallthrough', async () => {
  const app = express();
  app.use(express.json());
  const mock = createMockTmsRouter({ errorRate500: 0, dropWriteResponseRate: 0, rateLimitPerMin: 200, ndrs: [makeNdr()] });
  app.use('/v1', mock.router);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  const base = `http://127.0.0.1:${addr.port}`;

  const store = new AppStore(':memory:');
  const tms = new TmsClient({ baseUrl: base, apiKey: 'llm-e2e', store, rateLimitPerMin: 200 });

  let nextLlmPayload: Record<string, unknown> = { intent: 'reattempt', day_offset: 2 };
  const llmFetch: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify(nextLlmPayload) }] } }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );

  const agent = new NdrAgent(store, tms, llmFetch);

  try {
    await withKeys({ openAi: '', gemini: 'AIzaAgentTestKey777', geminiModel: 'gemini-3.1-flash-lite' }, async () => {
      // 1. ADDRESS_ISSUE non-address message MUST reach Gemini and ask for morning/afternoon/evening
      const started = agent.startConversation({ ndr: makeNdr(), tmsApiKey: 'llm-e2e' });
      const cid = started.conversation.id;
      const r1 = await agent.handleCustomerMessage(cid, "call me 9876543210, I'm out of station till day after");
      assert.equal(r1.conversation.llm_calls, 1);
      assert.equal(r1.conversation.draft_address.line1, undefined);
      assert.match(r1.replies[0].text, /morning, afternoon, or evening/i);
      const tl = store.getTimeline('DLVLLM1001');
      assert.ok(tl.some((e) => e.event_type === 'customer_replied' && e.summary.includes('[PHONE]')));

      // 2. Enforce allowed_actions on LLM address_update & prepaid
      const cfg = store.getBrandConfig('boAt');
      store.upsertBrandConfig({ ...cfg, allowed_actions: ['reattempt', 'rto'], updated_at: new Date().toISOString() });

      nextLlmPayload = { intent: 'address_update', line1: 'Plot 5, MG Road', landmark: 'Metro', pincode: '560038' };
      const rAddrBlocked = await agent.handleCustomerMessage(cid, 'hmm actually maybe change where it goes');
      assert.equal(rAddrBlocked.replies[0].tag, 'action_disabled');

      nextLlmPayload = { intent: 'prepaid' };
      const rPrepBlocked = await agent.handleCustomerMessage(cid, 'want to settle via link maybe');
      assert.equal(rPrepBlocked.replies[0].tag, 'action_disabled');

      // 3. LLM no_promise & redirect set outcome_action
      nextLlmPayload = { intent: 'no_promise', reply: 'Sorry, we cannot offer any special price.' };
      const rNoPromise = await agent.handleCustomerMessage(cid, 'can you cut the price a bit');
      assert.equal(rNoPromise.conversation.outcome_action, 'no_promise');

      nextLlmPayload = { intent: 'redirect' };
      const rRedirect = await agent.handleCustomerMessage(cid, 'what is the weather in Pune');
      assert.equal(rRedirect.conversation.outcome_action, 'redirect');

      // 4. LLM clarify with no reply falls through to standard clarification prompt
      nextLlmPayload = { intent: 'clarify' };
      const rClarify = await agent.handleCustomerMessage(cid, '???');
      assert.equal(rClarify.replies[0].tag, 'clarify');
    });
  } finally {
    store.close();
    server.close();
  }
});
