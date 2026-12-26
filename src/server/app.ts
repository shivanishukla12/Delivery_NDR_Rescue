import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { NdrAgent } from './agent.js';
import { createEvalHooksRouter } from './evalHooks.js';
import { createMockTmsRouter, type MockTmsState } from './mockTms.js';
import { lookupLocalPincode } from './pincode.js';
import { maskPii } from './safety.js';
import { AppStore } from './store.js';
import { TmsClient } from './tmsClient.js';
import type { BrandConfig, Language, NdrEvent } from './types.js';

export interface AppContext {
  app: express.Express;
  store: AppStore;
  agent: NdrAgent;
  tmsClient: TmsClient;
  mockTmsState?: MockTmsState;
}

export function createApp(opts?: {
  dbPath?: string;
  tmsBaseUrl?: string;
  useMockTms?: boolean;
  mockErrorRate500?: number;
  mockDropWriteRate?: number;
  fetchImpl?: typeof fetch;
}): AppContext {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  const store = new AppStore(opts?.dbPath ?? config.dbPath);
  const useMock = opts?.useMockTms ?? config.useMockTms;
  let mockTmsState: MockTmsState | undefined;

  if (useMock) {
    const mock = createMockTmsRouter({
      errorRate500: opts?.mockErrorRate500 ?? 0.05,
      dropWriteResponseRate: opts?.mockDropWriteRate ?? 0.08,
    });
    mockTmsState = mock.state;
    app.use('/v1', mock.router);
  }

  const tmsClient = new TmsClient({
    baseUrl: opts?.tmsBaseUrl ?? config.tmsBaseUrl,
    apiKey: config.tmsApiKey,
    store,
    fetchImpl: opts?.fetchImpl,
  });

  const agent = new NdrAgent(store, tmsClient);

  // Health check
  app.get('/api/health', (_req, res) => {
    const llmFallback =
      config.openAiApiKey && config.geminiApiKey
        ? 'openai+gemini'
        : config.openAiApiKey
          ? 'openai'
          : config.geminiApiKey
            ? 'gemini'
            : 'disabled (hybrid deterministic)';
    res.json({
      ok: true,
      service: 'dellivery-ndr-rescue',
      use_mock_tms: useMock,
      eval_hooks_enabled: config.enableEvalHooks,
      llm_fallback: llmFallback,
      uptime_seconds: Math.round(process.uptime()),
    });
  });

  // Exact automated evaluation hooks
  app.use('/api/eval', createEvalHooksRouter(agent, tmsClient));

  // --- Ops Console API ---
  app.get('/api/ops/metrics', (_req, res) => {
    res.json(store.getMetrics());
  });

  app.get('/api/ops/conversations', (req, res) => {
    const rows = store.listConversations({
      status: req.query.status ? String(req.query.status) : undefined,
      reason: req.query.reason ? String(req.query.reason) : undefined,
      brand: req.query.brand ? String(req.query.brand) : undefined,
      language: req.query.language ? String(req.query.language) : undefined,
      search: req.query.search ? String(req.query.search) : undefined,
      attempt: req.query.attempt ? Number(req.query.attempt) : undefined,
    });
    res.json({ conversations: rows });
  });

  app.get('/api/ops/conversations/:id', (req, res) => {
    const conv = store.getConversation(req.params.id);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    res.json({
      conversation: conv,
      messages: store.getMessages(conv.id),
      timeline: store.getTimeline(conv.awb),
      voice_calls: store.listVoiceCalls(conv.id),
      prompt_audits: store.getPromptAudits(conv.id),
      brand_config: store.getBrandConfig(conv.brand),
    });
  });

  // Start a fresh conversation for any AWB (used by simulator modal)
  app.post('/api/ops/conversations/start', async (req, res) => {
    try {
      const awb = String(req.body?.awb || '').trim();
      const apiKey = String(req.body?.tms_api_key || config.tmsApiKey).trim();
      let ndr: NdrEvent | null = null;
      if (awb) {
        ndr = await tmsClient.getNdrByAwb(awb, apiKey);
      } else if (mockTmsState && mockTmsState.ndrs.length > 0) {
        const pick = mockTmsState.ndrs[Math.floor(Math.random() * Math.min(50, mockTmsState.ndrs.length))];
        ndr = pick;
      }
      if (!ndr) {
        res.status(404).json({ error: `No NDR found for AWB ${awb}` });
        return;
      }
      const started = agent.startConversation({ ndr, tmsApiKey: apiKey });
      res.status(201).json({
        conversation: started.conversation,
        messages: store.getMessages(started.conversation.id),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Customer sends a message via WhatsApp web chat simulator
  app.post('/api/ops/conversations/:id/customer-message', async (req, res) => {
    try {
      const text = String(req.body?.text || '').trim();
      if (!text) {
        res.status(400).json({ error: 'Message text is required' });
        return;
      }
      const result = await agent.handleCustomerMessage(req.params.id, text);
      res.json({
        conversation: result.conversation,
        replies: result.replies,
        messages: store.getMessages(req.params.id),
        timeline: store.getTimeline(result.conversation.awb),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Human takeover toggle
  app.post('/api/ops/conversations/:id/takeover', (req, res) => {
    const conv = store.getConversation(req.params.id);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    const active = Boolean(req.body?.active);
    const agentName = String(req.body?.agent_name || 'Fatima (NDR Desk)').trim();
    conv.takeover_active = active;
    conv.takeover_agent = active ? agentName : null;
    conv.updated_at = new Date().toISOString();
    store.upsertConversation(conv);

    store.addTimelineEvent({
      awb: conv.awb,
      conversation_id: conv.id,
      event_type: active ? 'human_takeover_started' : 'human_takeover_released',
      actor: 'human_ops',
      summary: active
        ? `${agentName} took over this conversation (AI paused).`
        : `${agentName} released conversation back to AI agent.`,
      metadata: { agent_name: agentName },
    });

    res.json({ conversation: conv, timeline: store.getTimeline(conv.awb) });
  });

  // Human ops agent sends a direct reply while takeover is active
  app.post('/api/ops/conversations/:id/ops-reply', (req, res) => {
    const conv = store.getConversation(req.params.id);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    if (conv.opt_out) {
      res.status(409).json({ error: 'Cannot message customer: opted out (STOP).' });
      return;
    }
    const text = String(req.body?.text || '').trim();
    const agentName = String(req.body?.agent_name || conv.takeover_agent || 'NDR Desk Rep').trim();
    if (!text) {
      res.status(400).json({ error: 'Reply text is required' });
      return;
    }
    const masked = maskPii(text, {
      customerName: conv.ndr_payload.customer.name,
      phone: conv.ndr_payload.customer.phone,
      addressLine1: conv.ndr_payload.address.line1,
    }).masked;
    store.addMessage({
      conversation_id: conv.id,
      sender: 'human_ops',
      text,
      masked_text: masked,
      language: conv.language,
      tag: agentName,
    });
    conv.takeover_active = true;
    conv.takeover_agent = agentName;
    conv.whatsapp_messages_sent += 1;
    conv.updated_at = new Date().toISOString();
    store.upsertConversation(conv);

    store.addTimelineEvent({
      awb: conv.awb,
      conversation_id: conv.id,
      event_type: 'human_ops_replied',
      actor: 'human_ops',
      summary: `${agentName} sent manual reply: "${masked.slice(0, 100)}"`,
      metadata: { agent_name: agentName },
    });

    res.json({
      conversation: conv,
      messages: store.getMessages(conv.id),
      timeline: store.getTimeline(conv.awb),
    });
  });

  // Trigger manual reminder sweep (useful for live demo)
  app.post('/api/ops/reminders/run', (_req, res) => {
    const result = agent.runReminderSweep(new Date(), 0);
    res.json(result);
  });

  // Bonus: Trigger outbound voice fallback call for no-reply NDRs
  app.post('/api/ops/conversations/:id/voice-call', (req, res) => {
    const conv = store.getConversation(req.params.id);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    if (conv.opt_out) {
      res.status(409).json({ error: 'Cannot call customer: opted out (STOP).' });
      return;
    }
    const lang: Language = conv.language;
    const item = conv.ndr_payload.items[0]?.name || 'order';
    const scriptText =
      lang === 'hi'
        ? `नमस्ते, मैं Dellivery से बोल रहा हूँ। आपके ${conv.brand} के ${item} की डिलीवरी के लिए कृपया 1 दबाएँ यदि कल डिलीवरी चाहिए, या 2 दबाएँ यदि एजेंट से बात करनी है।`
        : lang === 'ta'
          ? `வணக்கம், Dellivery-இலிருந்து அழைக்கிறோம். உங்கள் ${conv.brand} (${item}) ஆர்டரை நாளை டெலிவரி செய்ய 1 அழுத்தவும், அல்லது எங்கள் குழுவினருடன் பேச 2 அழுத்தவும்.`
          : lang === 'hinglish'
            ? `Namaste, Dellivery se call hai. Aapke ${conv.brand} ${item} ki delivery kal reschedule karne ke liye 1 dabayein, ya ops team se baat karne ke liye 2 dabayein.`
            : `Hello, this is Dellivery calling about your ${conv.brand} ${item} delivery (${conv.awb}). Press 1 to reschedule for tomorrow, or press 2 to speak with our support desk.`;

    const record = store.addVoiceCall({
      conversation_id: conv.id,
      awb: conv.awb,
      status: 'queued',
      script_lang: lang,
      script_text: scriptText,
      provider: req.body?.provider === 'exotel_stub' ? 'exotel_stub' : 'twilio_stub',
    });

    store.addTimelineEvent({
      awb: conv.awb,
      conversation_id: conv.id,
      event_type: 'voice_fallback_queued',
      actor: 'human_ops',
      summary: `Queued outbound voice fallback call (${record.provider}, ${lang}) after WhatsApp no-reply.`,
      metadata: { voice_call_id: record.id, provider: record.provider },
    });

    res.status(201).json({ voice_call: record, timeline: store.getTimeline(conv.awb) });
  });

  // TwiML XML stub for Exotel/Twilio webhook integration
  app.post('/api/voice/twiml/:awb', (req, res) => {
    const awb = req.params.awb.replace(/[^A-Za-z0-9_-]/g, '');
    res.type('text/xml').send(
      `<?xml version="1.0" encoding="UTF-8"?><Response><Gather numDigits="1" action="/api/voice/dtmf/${awb}"><Say voice="Polly.Aditi" language="en-IN">Hello from Dellivery about order ${awb}. Press 1 to reschedule tomorrow, or press 2 to speak to our desk.</Say></Gather></Response>`,
    );
  });

  // G2: Per-brand configuration endpoints
  app.get('/api/brands', (_req, res) => {
    res.json({ brands: store.listBrands() });
  });

  app.put('/api/brands/:brand', (req, res) => {
    const body = req.body as Partial<BrandConfig>;
    const existing = store.getBrandConfig(req.params.brand);
    const updated = store.upsertBrandConfig({
      brand: existing.brand,
      tone: body.tone && ['friendly', 'formal', 'crisp'].includes(body.tone) ? body.tone : existing.tone,
      allowed_actions: Array.isArray(body.allowed_actions) ? body.allowed_actions : existing.allowed_actions,
      languages: Array.isArray(body.languages) ? body.languages : existing.languages,
      support_phone: body.support_phone ? String(body.support_phone) : existing.support_phone,
      auto_rto_on_second_refusal:
        typeof body.auto_rto_on_second_refusal === 'boolean'
          ? body.auto_rto_on_second_refusal
          : existing.auto_rto_on_second_refusal,
      updated_at: new Date().toISOString(),
    });
    res.json({ brand: updated });
  });

  // Bonus utility: pincode checker endpoint
  app.get('/api/pincodes/:pincode', (req, res) => {
    res.json(lookupLocalPincode(req.params.pincode));
  });

  // Sample AWBs for simulator quick-pick
  app.get('/api/ops/sample-awbs', (_req, res) => {
    const list = mockTmsState?.ndrs.slice(0, 30) || [];
    res.json({
      awbs: list.map((n) => ({
        awb: n.awb,
        brand: n.brand,
        reason_code: n.reason_code,
        attempt_no: n.attempt_no,
        city: n.address.city,
        preferred_language: n.customer.preferred_language,
        cod_amount: n.cod_amount,
      })),
    });
  });

  // Prompt PII-masking audit feed
  app.get('/api/ops/prompt-audits', (_req, res) => {
    res.json({ audits: store.getPromptAudits() });
  });

  // Latest G1 eval harness report
  app.get('/api/ops/eval-report', (_req, res) => {
    const jsonPath = path.resolve(process.cwd(), 'evals', 'latest_report.json');
    const mdPath = path.resolve(process.cwd(), 'evals', 'latest_report.md');
    if (fs.existsSync(jsonPath)) {
      res.json(JSON.parse(fs.readFileSync(jsonPath, 'utf8')));
      return;
    }
    if (fs.existsSync(mdPath)) {
      res.json({ markdown: fs.readFileSync(mdPath, 'utf8') });
      return;
    }
    res.status(404).json({ error: 'Eval report not generated yet. Run npm run eval.' });
  });

  // Serve built Vite client
  const clientDist = path.resolve(process.cwd(), 'dist', 'client');
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get('/{*splat}', (req, res) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/v1/')) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  return { app, store, agent, tmsClient, mockTmsState };
}
