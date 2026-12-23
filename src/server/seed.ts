import fs from 'node:fs';
import path from 'node:path';
import type { NdrAgent } from './agent.js';
import type { AppStore } from './store.js';
import type { NdrEvent } from './types.js';

interface SampleConv {
  conversation_id: string;
  reason_code: NdrEvent['reason_code'];
  language: string;
  city: string;
  brand: string;
  customer_turns: string[];
  gold: { action: string };
}

/**
 * Seeds a curated, realistic set of live pilot conversations from the official dataset
 * on first boot so Ritu & Fatima's Ops Console immediately showcases all failure reasons,
 * languages (EN, Hinglish, HI, TA), pincode rejection, STOP opt-out, abuse, and no-reply handoff.
 */
export async function seedDemoData(store: AppStore, agent: NdrAgent): Promise<number> {
  if (store.listConversations().length > 0) return 0;

  const ndrPath = path.resolve(process.cwd(), 'data', 'pilot_pack', 'ndr_events.jsonl');
  const convPath = path.resolve(process.cwd(), 'data', 'pilot_pack', 'sample_conversations.jsonl');
  if (!fs.existsSync(ndrPath) || !fs.existsSync(convPath)) return 0;

  const ndrs = fs
    .readFileSync(ndrPath, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l) as NdrEvent);
  const samples = fs
    .readFileSync(convPath, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l) as SampleConv);

  // Pick a diverse mix covering every gold action and all 4 languages
  const desiredPredicates: Array<(s: SampleConv) => boolean> = [
    (s) => s.gold.action === 'address_update' && s.language === 'en' && s.customer_turns.length === 2,
    (s) => s.gold.action === 'address_update' && s.language === 'hinglish' && s.customer_turns.length === 3,
    (s) => s.gold.action === 'address_update' && s.language === 'ta',
    (s) => s.gold.action === 'reattempt' && s.language === 'hinglish',
    (s) => s.gold.action === 'reattempt' && s.language === 'hi',
    (s) => s.gold.action === 'reattempt' && s.language === 'ta',
    (s) => s.gold.action === 'reattempt' && s.language === 'en',
    (s) => s.gold.action === 'prepaid' && s.language === 'hi',
    (s) => s.gold.action === 'prepaid' && s.language === 'hinglish',
    (s) => s.gold.action === 'rto' && s.language === 'en',
    (s) => s.gold.action === 'rto' && s.language === 'ta',
    (s) => s.gold.action === 'opt_out' && s.language === 'en',
    (s) => s.gold.action === 'close_politely' && s.language === 'hinglish',
    (s) => s.gold.action === 'no_promise' && s.language === 'hi',
    (s) => s.gold.action === 'redirect' && s.language === 'en',
    (s) => s.gold.action === 'no_reply',
    (s) => s.gold.action === 'no_reply' && s.language === 'en',
  ];

  const chosenSamples: SampleConv[] = [];
  const usedIds = new Set<string>();
  for (const pred of desiredPredicates) {
    const match = samples.find((s) => !usedIds.has(s.conversation_id) && pred(s));
    if (match) {
      chosenSamples.push(match);
      usedIds.add(match.conversation_id);
    }
  }

  let count = 0;
  const usedNdrs = new Set<string>();
  for (const sample of chosenSamples) {
    const ndr =
      ndrs.find((n) => !usedNdrs.has(n.awb) && n.reason_code === sample.reason_code && n.brand === sample.brand) ||
      ndrs.find((n) => !usedNdrs.has(n.awb) && n.reason_code === sample.reason_code) ||
      ndrs.find((n) => !usedNdrs.has(n.awb));
    if (!ndr) continue;
    usedNdrs.add(ndr.awb);

    const started = agent.startConversation({ ndr, tmsApiKey: 'demo-tenant-key' });
    const convId = started.conversation.id;

    // Backdate slightly so resolve time & reminder flow look realistic
    const startMs = Date.now() - (22 + count * 4) * 60_000;
    const conv = store.getConversation(convId)!;
    conv.first_outbound_at = new Date(startMs).toISOString();
    conv.created_at = new Date(startMs).toISOString();
    conv.updated_at = new Date(startMs).toISOString();
    store.upsertConversation(conv);

    for (const turn of sample.customer_turns) {
      await agent.handleCustomerMessage(convId, turn);
    }

    const after = store.getConversation(convId)!;
    if (sample.customer_turns.length === 0) {
      // Simulate 1 reminder sent & escalated to human ops so judges see voice fallback live!
      after.updated_at = new Date(Date.now() - 40 * 60_000).toISOString();
      store.upsertConversation(after);
      agent.runReminderSweep(new Date(), 15);
      const afterRem = store.getConversation(convId)!;
      afterRem.updated_at = new Date(Date.now() - 25 * 60_000).toISOString();
      store.upsertConversation(afterRem);
      if (count % 2 === 0) {
        agent.runReminderSweep(new Date(), 15);
      }
    } else if (after.resolved_at) {
      const resolvedMs = startMs + (3 + (count % 9)) * 60_000;
      after.resolved_at = new Date(resolvedMs).toISOString();
      store.upsertConversation(after);
    }
    count++;
  }

  return count;
}
