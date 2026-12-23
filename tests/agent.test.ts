import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/server/app.js';
import { isSunday, resolveDeliveryDate } from '../src/server/schedule.js';

test('resolveDeliveryDate skips Sundays and clamps to 0..3 days', () => {
  // Saturday 2026-12-19 UTC morning -> +1 day is Sunday 2026-12-20 IST
  const sat = new Date('2026-12-19T06:00:00Z');
  const resolved = resolveDeliveryDate(1, sat);
  assert.equal(resolved.adjustedFromSunday, true);
  assert.equal(isSunday(new Date(`${resolved.date}T06:00:00Z`)), false);
  assert.equal(resolved.date, '2026-12-21');
});

test('Exact automated eval hooks contract works end-to-end with pincode rejection and STOP', async () => {
  const ctx = createApp({
    dbPath: ':memory:',
    useMockTms: true,
    mockErrorRate500: 0,
    mockDropWriteRate: 0,
  });

  const server = http.createServer(ctx.app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  const base = `http://127.0.0.1:${addr.port}`;

  // Point client at ephemeral server port
  const { TmsClient } = await import('../src/server/tmsClient.js');
  const { NdrAgent } = await import('../src/server/agent.js');
  const localTms = new TmsClient({ baseUrl: base, apiKey: 'eval-test', store: ctx.store, rateLimitPerMin: 100 });
  const localAgent = new NdrAgent(ctx.store, localTms);
  Object.assign(ctx.agent, localAgent);
  Object.assign(ctx.tmsClient, localTms);

  try {
    // 1. Address issue conversation with invalid 5-digit pincode first
    const addrNdr = ctx.mockTmsState!.ndrs.find((n) => n.reason_code === 'ADDRESS_ISSUE')!;
    const startRes = await fetch(`${base}/api/eval/conversations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ awb: addrNdr.awb, tms_api_key: 'eval-key' }),
    });
    assert.equal(startRes.status, 200);
    const startData = (await startRes.json()) as { conversation_id: string; messages: Array<{ text: string }> };
    assert.ok(startData.conversation_id);
    assert.ok(startData.messages.length >= 1);

    const turn1 = await fetch(`${base}/api/eval/conversations/${startData.conversation_id}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: 'Address galat hai. Flat 302, Shanti Apartments, Sector 21, SBI ATM ke paas, pincode 41102',
      }),
    });
    const d1 = (await turn1.json()) as { messages: Array<{ text: string }> };
    assert.match(d1.messages[0].text, /41102/);

    const turn2 = await fetch(`${base}/api/eval/conversations/${startData.conversation_id}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Sorry, 411021 hai' }),
    });
    const d2 = (await turn2.json()) as { messages: Array<{ text: string }> };
    assert.match(d2.messages[0].text, /411021/);

    const turn3 = await fetch(`${base}/api/eval/conversations/${startData.conversation_id}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Haan sahi hai' }),
    });
    const d3 = (await turn3.json()) as { messages: Array<{ text: string }> };
    assert.match(d3.messages[0].text, /411021/);

    const actions = ctx.mockTmsState!.shipmentActions.get(addrNdr.awb) || [];
    assert.equal(actions.length, 1);
    assert.equal(actions[0].action, 'address_update');

    // 2. STOP opt-out locks future messages
    const nrNdr = ctx.mockTmsState!.ndrs.find((n) => n.reason_code === 'CUSTOMER_NOT_REACHABLE')!;
    const stopStart = await fetch(`${base}/api/eval/conversations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ awb: nrNdr.awb, tms_api_key: 'eval-key' }),
    });
    const stopData = (await stopStart.json()) as { conversation_id: string };
    const stopReply = await fetch(`${base}/api/eval/conversations/${stopData.conversation_id}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'STOP' }),
    });
    const sd = (await stopReply.json()) as { messages: Array<{ text: string }> };
    assert.equal(sd.messages.length, 1);

    const silentReply = await fetch(`${base}/api/eval/conversations/${stopData.conversation_id}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'hello?' }),
    });
    const sil = (await silentReply.json()) as { messages: Array<{ text: string }> };
    assert.equal(sil.messages.length, 0, 'Must send nothing after STOP opt-out');
  } finally {
    ctx.store.close();
    server.close();
  }
});
