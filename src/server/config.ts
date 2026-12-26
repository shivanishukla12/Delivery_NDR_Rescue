import fs from 'node:fs';
import path from 'node:path';

function loadDotEnv() {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadDotEnv();

function bool(val: string | undefined, fallback: boolean): boolean {
  if (val === undefined || val === '') return fallback;
  return val.toLowerCase() === 'true' || val === '1' || val.toLowerCase() === 'yes';
}

function num(val: string | undefined, fallback: number): number {
  const parsed = Number(val);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export const config = {
  port: num(process.env.PORT, 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  dbPath: process.env.DB_PATH || path.resolve(process.cwd(), 'data', 'ndr_rescue.sqlite'),
  enableEvalHooks: bool(process.env.ENABLE_EVAL_HOOKS, true),
  useMockTms: bool(process.env.USE_MOCK_TMS, true),
  tmsBaseUrl: (process.env.TMS_BASE_URL || `http://127.0.0.1:${num(process.env.PORT, 3000)}`).replace(/\/+$/, ''),
  evalTmsBaseUrl: (process.env.EVAL_TMS_BASE_URL || 'https://d2fx6o52qv8n2b.cloudfront.net').replace(/\/+$/, ''),
  tmsApiKey: process.env.TMS_API_KEY || 'demo-tenant-key',
  tmsRateLimitPerMin: num(process.env.TMS_RATE_LIMIT_PER_MIN, 30),
  tmsMaxRetries: num(process.env.TMS_MAX_RETRIES, 4),
  enableWorker: bool(process.env.ENABLE_WORKER, true),
  pollIntervalMs: num(process.env.POLL_INTERVAL_MS, 60_000),
  reminderAfterMinutes: num(process.env.REMINDER_AFTER_MINUTES, 15),
  openAiApiKey: process.env.OPENAI_API_KEY || '',
  openAiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite',
  whatsappUtilityCostInr: num(process.env.WHATSAPP_UTILITY_MSG_COST_INR, 0.35),
  whatsappReplyCostInr: num(process.env.WHATSAPP_SESSION_REPLY_COST_INR, 0.05),
  llmEstCallCostInr: num(process.env.LLM_EST_CALL_COST_INR, 0.12),
  avgRtoCostInr: num(process.env.AVG_RTO_COST_INR, 175),
};
