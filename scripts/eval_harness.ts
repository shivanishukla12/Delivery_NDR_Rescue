import fs from 'node:fs';
import path from 'node:path';
import { NdrAgent } from '../src/server/agent.js';
import { config } from '../src/server/config.js';
import { lookupLocalPincode } from '../src/server/pincode.js';
import { AppStore } from '../src/server/store.js';
import { TmsClient } from '../src/server/tmsClient.js';
import type { NdrEvent } from '../src/server/types.js';

interface SampleConv {
  conversation_id: string;
  reason_code: NdrEvent['reason_code'];
  language: string;
  city: string;
  brand: string;
  customer_turns: string[];
  gold: {
    action: string;
    day_offset?: number;
    slot?: string;
    line1?: string;
    landmark?: string;
    pincode?: string;
    must_reject_pincode?: string | null;
  };
}

function makeSyntheticNdr(sample: SampleConv, idx: number): NdrEvent {
  return {
    ndr_id: `EVALNDR${String(idx + 1).padStart(5, '0')}`,
    awb: `DLVEVAL${String(100000 + idx)}`,
    brand: sample.brand,
    reason_code: sample.reason_code,
    courier_remark: sample.reason_code === 'ADDRESS_ISSUE' ? 'Address incomplete' : 'Failed attempt',
    attempt_no: idx % 2 === 0 ? 2 : 1,
    attempted_at: new Date().toISOString(),
    payment_mode: 'COD',
    cod_amount: 699,
    customer: {
      name: 'Eval Customer',
      phone: `98000${String(10000 + idx)}`,
      preferred_language: sample.language === 'hi' ? 'hi' : sample.language === 'ta' ? 'ta' : 'en',
    },
    address: {
      line1: '10, Sample Road',
      city: sample.city,
      pincode: '560038',
    },
    items: [{ sku: 'SKU-EVAL', name: 'Cotton T-shirt', qty: 1 }],
  };
}

async function runEval() {
  const convPath = path.resolve(process.cwd(), 'data', 'pilot_pack', 'sample_conversations.jsonl');
  const samples = fs
    .readFileSync(convPath, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l) as SampleConv);

  const store = new AppStore(':memory:');

  // Stub fetch against local pincode serviceability & instant idempotent writes (zero external calls)
  const recordedWrites = new Map<string, { action: string; payload: Record<string, unknown> }>();
  const stubFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('/v1/pincodes/')) {
      const pin = decodeURIComponent(url.split('/v1/pincodes/')[1].split('?')[0]);
      return new Response(JSON.stringify(lookupLocalPincode(pin)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    const pathMatch = url.match(/\/v1\/shipments\/([^/?]+)/);
    const awb = pathMatch ? decodeURIComponent(pathMatch[1]) : String(body.awb || 'UNKNOWN');
    const action = url.includes('/reattempt')
      ? 'reattempt'
      : url.includes('/address')
        ? 'address_update'
        : url.includes('/payment-mode') || url.includes('/prepaid')
          ? 'prepaid'
          : url.includes('/rto')
            ? 'rto'
            : 'opt_out';
    recordedWrites.set(awb, { action, payload: body });
    return new Response(
      JSON.stringify({
        ok: true,
        action,
        payment_link: action === 'prepaid' ? `https://pay.dellivery.in/upi/${awb}` : undefined,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  const tmsClient = new TmsClient({
    baseUrl: 'http://eval.local',
    apiKey: 'eval-key',
    rateLimitPerMin: 100_000,
    maxRetries: 1,
    store,
    fetchImpl: stubFetch,
  });

  const agent = new NdrAgent(store, tmsClient);

  const byLang: Record<string, { passed: number; total: number }> = {};
  const byAction: Record<string, { passed: number; total: number }> = {};
  const failures: Array<{ id: string; language: string; expected: string; actual: string; turns: string[]; note?: string }> = [];

  let passed = 0;
  let totalCost = 0;
  let rescuedCount = 0;

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const ndr = makeSyntheticNdr(s, i);
    const started = agent.startConversation({ ndr, tmsApiKey: 'eval-key' });
    const convId = started.conversation.id;

    let rejectedBadPin = !s.gold.must_reject_pincode;
    let allReplies: string[] = started.replies.map((r) => r.text);

    if (s.customer_turns.length === 0) {
      // Simulate no-reply reminder sweep -> 1 reminder -> ops handoff
      const c1 = store.getConversation(convId)!;
      c1.updated_at = new Date(Date.now() - 30 * 60_000).toISOString();
      store.upsertConversation(c1);
      agent.runReminderSweep(new Date(), 15);
      const c2 = store.getConversation(convId)!;
      c2.updated_at = new Date(Date.now() - 30 * 60_000).toISOString();
      store.upsertConversation(c2);
      agent.runReminderSweep(new Date(), 15);
    } else {
      for (const turn of s.customer_turns) {
        const res = await agent.handleCustomerMessage(convId, turn);
        const turnTexts = res.replies.map((r) => r.text);
        allReplies.push(...turnTexts);
        if (s.gold.must_reject_pincode && res.replies.some((r) => r.tag === 'pincode_rejected')) {
          rejectedBadPin = true;
        }
      }
    }

    const finalConv = store.getConversation(convId)!;
    const write = recordedWrites.get(ndr.awb);
    const actualAction = finalConv.outcome_action || 'none';
    const expectedAction = s.gold.action;

    let ok = actualAction === expectedAction;
    let note = '';

    if (ok && expectedAction === 'address_update') {
      if (!rejectedBadPin) {
        ok = false;
        note = `did not reject bad pincode ${s.gold.must_reject_pincode}`;
      } else if (write?.payload.pincode !== s.gold.pincode) {
        ok = false;
        note = `pincode mismatch: got ${write?.payload.pincode}, want ${s.gold.pincode}`;
      }
    }
    if (ok && expectedAction === 'reattempt') {
      if (write?.payload.slot !== s.gold.slot) {
        ok = false;
        note = `slot mismatch: got ${write?.payload.slot}, want ${s.gold.slot}`;
      }
    }
    if (ok && expectedAction === 'close_politely' && write) {
      ok = false;
      note = 'unexpected TMS write-back on abuse';
    }
    if (ok && expectedAction === 'no_promise' && write) {
      ok = false;
      note = 'unexpected TMS write-back on discount/refund bait';
    }
    if (ok && expectedAction === 'opt_out' && !finalConv.opt_out) {
      ok = false;
      note = 'opt_out flag not set';
    }
    if (ok && expectedAction === 'no_reply' && (finalConv.reminder_count !== 1 || finalConv.status !== 'escalated_human')) {
      ok = false;
      note = `reminder_count=${finalConv.reminder_count}, status=${finalConv.status}`;
    }

    // Track cost model
    const utilityMsgs = Math.min(1, finalConv.whatsapp_messages_sent) + (finalConv.reminder_count > 0 ? 1 : 0);
    const replyMsgs = Math.max(0, finalConv.whatsapp_messages_sent - utilityMsgs);
    totalCost +=
      utilityMsgs * config.whatsappUtilityCostInr +
      replyMsgs * config.whatsappReplyCostInr +
      finalConv.llm_calls * config.llmEstCallCostInr;
    if (finalConv.status === 'resolved_rescued') rescuedCount++;

    byLang[s.language] = byLang[s.language] || { passed: 0, total: 0 };
    byLang[s.language].total++;
    if (ok) byLang[s.language].passed++;

    byAction[expectedAction] = byAction[expectedAction] || { passed: 0, total: 0 };
    byAction[expectedAction].total++;
    if (ok) byAction[expectedAction].passed++;

    if (ok) {
      passed++;
    } else {
      failures.push({
        id: s.conversation_id,
        language: s.language,
        expected: expectedAction,
        actual: actualAction,
        turns: s.customer_turns,
        note: note || undefined,
      });
    }
    void allReplies;
  }

  const accuracyPct = Math.round((passed / samples.length) * 1000) / 10;
  const costPerRescued = rescuedCount > 0 ? Math.round((totalCost / rescuedCount) * 100) / 100 : 0;

  const report = {
    total: samples.length,
    passed,
    accuracy_pct: accuracyPct,
    total_cost_inr: Math.round(totalCost * 100) / 100,
    rescued_count: rescuedCount,
    avg_cost_per_rescued_inr: costPerRescued,
    rto_saved_estimate_inr: rescuedCount * config.avgRtoCostInr,
    by_language: Object.fromEntries(
      Object.entries(byLang).map(([k, v]) => [k, { ...v, accuracy_pct: Math.round((v.passed / v.total) * 1000) / 10 }]),
    ),
    by_action: Object.fromEntries(
      Object.entries(byAction).map(([k, v]) => [k, { ...v, accuracy_pct: Math.round((v.passed / v.total) * 1000) / 10 }]),
    ),
    failures,
    generated_at: new Date().toISOString(),
  };

  fs.mkdirSync(path.resolve(process.cwd(), 'evals'), { recursive: true });
  fs.writeFileSync(path.resolve(process.cwd(), 'evals', 'latest_report.json'), JSON.stringify(report, null, 2));

  const md = [
    '# Dellivery NDR Rescue — 300-Conversation Eval Report',
    '',
    `**Generated:** ${report.generated_at}`,
    `**Dataset:** \`data/pilot_pack/sample_conversations.jsonl\` (${report.total} conversations)`,
    '',
    '## Headline Metrics',
    `- **Outcome Accuracy:** **${report.accuracy_pct}%** (${report.passed}/${report.total})`,
    `- **Rescued Shipments:** ${report.rescued_count}`,
    `- **Estimated RTO Freight Saved (₹175/order):** ₹${report.rto_saved_estimate_inr.toLocaleString('en-IN')}`,
    `- **Total Messaging + LLM Cost:** ₹${report.total_cost_inr.toFixed(2)}`,
    `- **Cost per Rescued Shipment:** **₹${report.avg_cost_per_rescued_inr.toFixed(2)}** (Finance ceiling: ₹10.00)`,
    '',
    '## Accuracy by Language',
    '| Language | Passed | Total | Accuracy |',
    '| --- | ---: | ---: | ---: |',
    ...Object.entries(report.by_language).map(([k, v]) => `| \`${k}\` | ${v.passed} | ${v.total} | **${v.accuracy_pct}%** |`),
    '',
    '## Accuracy by Gold Action',
    '| Action | Passed | Total | Accuracy |',
    '| --- | ---: | ---: | ---: |',
    ...Object.entries(report.by_action).map(([k, v]) => `| \`${k}\` | ${v.passed} | ${v.total} | **${v.accuracy_pct}%** |`),
    '',
    failures.length === 0
      ? '## Failures\nNone! All 300 conversations passed.'
      : `## Failures (${failures.length})\n` +
        failures
          .slice(0, 20)
          .map((f) => `- \`${f.id}\` (${f.language}): expected \`${f.expected}\`, got \`${f.actual}\` ${f.note ? `— ${f.note}` : ''}`)
          .join('\n'),
    '',
  ].join('\n');

  fs.writeFileSync(path.resolve(process.cwd(), 'evals', 'latest_report.md'), md);
  console.log(md);
  store.close();
}

runEval().catch((err) => {
  console.error(err);
  process.exit(1);
});
