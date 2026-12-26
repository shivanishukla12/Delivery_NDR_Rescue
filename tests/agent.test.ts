import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../src/server/app.js';
import { lookupLocalPincode } from '../src/server/pincode.js';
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

test('pan-India pincode directory covers Bhubaneswar/Cuttack and postal zones while rejecting invalid/unserviceable', () => {
  const bbsr = lookupLocalPincode('752054');
  assert.equal(bbsr.serviceable, true);
  assert.equal(bbsr.city, 'Bhubaneswar');

  const ctc = lookupLocalPincode('753001');
  assert.equal(ctc.serviceable, true);
  assert.equal(ctc.city, 'Cuttack');

  const zoneFallback = lookupLocalPincode('273001');
  assert.equal(zoneFallback.serviceable, true);
  assert.ok(zoneFallback.hub);

  for (const bad of ['41102', '11001', '011001', '900001']) {
    assert.equal(lookupLocalPincode(bad).serviceable, false, `Expected invalid format rejected: ${bad}`);
  }
  for (const blocked of ['110099', '400099', '560099', '600099', '999999', '000000']) {
    assert.equal(lookupLocalPincode(blocked).serviceable, false, `Expected unserviceable rejected: ${blocked}`);
  }
});

test('plain landmark reply preserves line1 and does not require "near"/"landmark" keyword', async () => {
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

  const { TmsClient } = await import('../src/server/tmsClient.js');
  const { NdrAgent } = await import('../src/server/agent.js');
  const localTms = new TmsClient({ baseUrl: base, apiKey: 'lm-test', store: ctx.store, rateLimitPerMin: 100 });
  Object.assign(ctx.agent, new NdrAgent(ctx.store, localTms));
  Object.assign(ctx.tmsClient, localTms);

  try {
    const addrNdr = ctx.mockTmsState!.ndrs.find((n) => n.reason_code === 'ADDRESS_ISSUE')!;
    const started = ctx.agent.startConversation({ ndr: addrNdr, tmsApiKey: 'lm-test' });
    const convId = started.conversation.id;

    await ctx.agent.handleCustomerMessage(convId, 'House 14, Lane 3, Indiranagar');
    const afterLm = await ctx.agent.handleCustomerMessage(convId, 'VIT College');
    assert.equal(afterLm.conversation.draft_address.line1, 'House 14, Lane 3, Indiranagar');
    assert.equal(afterLm.conversation.draft_address.landmark, 'VIT College');
  } finally {
    ctx.store.close();
    server.close();
  }
});

test('address update strips intent prefix, accepts standalone 752054, trims "Near ", and persists city/pincode in SQLite', async () => {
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

  const { TmsClient } = await import('../src/server/tmsClient.js');
  const { NdrAgent } = await import('../src/server/agent.js');
  const localTms = new TmsClient({ baseUrl: base, apiKey: 'bbsr-test', store: ctx.store, rateLimitPerMin: 100 });
  Object.assign(ctx.agent, new NdrAgent(ctx.store, localTms));
  Object.assign(ctx.tmsClient, localTms);

  try {
    const addrNdr = ctx.mockTmsState!.ndrs.find((n) => n.reason_code === 'ADDRESS_ISSUE')!;
    const started = ctx.agent.startConversation({ ndr: addrNdr, tmsApiKey: 'bbsr-test' });
    const convId = started.conversation.id;

    await ctx.agent.handleCustomerMessage(convId, 'Change delivery address: Plot 42, KIIT Road, Landmark: Near HDFC ATM');
    const pinStep = await ctx.agent.handleCustomerMessage(convId, '752054');
    assert.equal(pinStep.conversation.pending_outcome?.action, 'address_update');
    assert.equal(pinStep.conversation.pending_outcome?.line1, 'Plot 42, KIIT Road');
    assert.equal(pinStep.conversation.pending_outcome?.landmark, 'HDFC ATM');
    assert.equal(pinStep.conversation.pending_outcome?.city, 'Bhubaneswar');
    assert.equal(pinStep.conversation.pending_outcome?.pincode, '752054');

    await ctx.agent.handleCustomerMessage(convId, 'Yes');
    const reloaded = ctx.store.getConversation(convId)!;
    assert.equal(reloaded.ndr_payload.address.city, 'Bhubaneswar');
    assert.equal(reloaded.ndr_payload.address.pincode, '752054');
    assert.equal(reloaded.ndr_payload.address.line1, 'Plot 42, KIIT Road');
    assert.equal(reloaded.ndr_payload.address.landmark, 'HDFC ATM');
  } finally {
    ctx.store.close();
    server.close();
  }
});

test('eval hooks route external grader AWBs to EVAL_TMS_BASE_URL and confirm with "haan ji"', async () => {
  const { config } = await import('../src/server/config.js');
  const { TmsClient } = await import('../src/server/tmsClient.js');
  const { NdrAgent } = await import('../src/server/agent.js');
  const { createMockTmsRouter } = await import('../src/server/mockTms.js');
  const express = (await import('express')).default;

  // Spin up a separate "hosted grader sandbox" server
  const remoteApp = express();
  remoteApp.use(express.json());
  const remoteNdr = {
    ndr_id: 'REMOTE-1',
    awb: 'DLVREMOTE777',
    brand: 'boAt',
    reason_code: 'CUSTOMER_NOT_REACHABLE' as const,
    courier_remark: 'Phone off',
    attempt_no: 2,
    attempted_at: new Date().toISOString(),
    payment_mode: 'COD' as const,
    cod_amount: 899,
    customer: { name: 'Riya Verma', phone: '9988776655', preferred_language: 'en' as const },
    address: { line1: '9 Park Lane', city: 'Delhi', pincode: '110001' },
    items: [{ sku: 'R1', name: 'Watch', qty: 1 }],
  };
  const remoteMock = createMockTmsRouter({
    errorRate500: 0,
    dropWriteResponseRate: 0,
    rateLimitPerMin: 200,
    ndrs: [remoteNdr],
  });
  remoteApp.use('/v1', remoteMock.router);
  const remoteServer = http.createServer(remoteApp);
  await new Promise<void>((resolve) => remoteServer.listen(0, '127.0.0.1', () => resolve()));
  const remotePort = (remoteServer.address() as { port: number }).port;
  const remoteBase = `http://127.0.0.1:${remotePort}`;

  // Main app with its own local mock TMS (does NOT contain DLVREMOTE777)
  const prevEvalBase = config.evalTmsBaseUrl;
  config.evalTmsBaseUrl = remoteBase;
  const ctx = createApp({
    dbPath: ':memory:',
    useMockTms: true,
    mockErrorRate500: 0,
    mockDropWriteRate: 0,
  });
  const appServer = http.createServer(ctx.app);
  await new Promise<void>((resolve) => appServer.listen(0, '127.0.0.1', () => resolve()));
  const appPort = (appServer.address() as { port: number }).port;
  const appBase = `http://127.0.0.1:${appPort}`;

  const localTms = new TmsClient({ baseUrl: appBase, apiKey: 'local-key', store: ctx.store, rateLimitPerMin: 200 });
  Object.assign(ctx.tmsClient, localTms);
  Object.assign(ctx.agent, new NdrAgent(ctx.store, localTms));

  try {
    const startRes = await fetch(`${appBase}/api/eval/conversations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ awb: 'DLVREMOTE777', tms_api_key: 'grader-key-123' }),
    });
    assert.equal(startRes.status, 200);
    const startData = (await startRes.json()) as { conversation_id: string };
    const persisted = ctx.store.getConversation(startData.conversation_id)!;
    assert.equal(persisted.tms_base_url, remoteBase);

    await fetch(`${appBase}/api/eval/conversations/${startData.conversation_id}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'kal shaam ko bhej do' }),
    });
    const confirmRes = await fetch(`${appBase}/api/eval/conversations/${startData.conversation_id}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'haan ji' }),
    });
    assert.equal(confirmRes.status, 200);

    // Write-back must land on the REMOTE sandbox, NOT local mock!
    assert.equal((remoteMock.state.shipmentActions.get('DLVREMOTE777') || []).length, 1);
    assert.equal((ctx.mockTmsState!.shipmentActions.get('DLVREMOTE777') || []).length, 0);
  } finally {
    config.evalTmsBaseUrl = prevEvalBase;
    ctx.store.close();
    appServer.close();
    remoteServer.close();
  }
});
