import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createMockTmsRouter } from '../src/server/mockTms.js';
import { AppStore } from '../src/server/store.js';
import { TmsClient, buildIdempotencyKey } from '../src/server/tmsClient.js';
import express from 'express';

test('buildIdempotencyKey is deterministic across key order', () => {
  const k1 = buildIdempotencyKey('DLV100', 'reattempt', { slot: 'evening', date: '2026-12-22' });
  const k2 = buildIdempotencyKey('DLV100', 'reattempt', { date: '2026-12-22', slot: 'evening' });
  assert.equal(k1, k2);
});

test('TmsClient retries 500s and NEVER double-books when write response is dropped', async () => {
  const app = express();
  app.use(express.json());
  const mock = createMockTmsRouter({
    errorRate500: 0,
    dropWriteResponseRate: 1.0, // Always drop the FIRST response AFTER succeeding!
    rateLimitPerMin: 100,
    ndrs: [],
  });
  app.use('/v1', mock.router);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  const store = new AppStore(':memory:');

  try {
    const client = new TmsClient({
      baseUrl: `http://127.0.0.1:${addr.port}`,
      apiKey: 'test-key',
      maxRetries: 3,
      baseDelayMs: 20,
      store,
    });

    const first = await client.scheduleReattempt('DLV999', { date: '2026-12-22', slot: 'evening' });
    assert.equal(first.ok, true);
    assert.equal(first.deduplicated, true, 'Retry after dropped response must hit TMS dedupe');

    const second = await client.scheduleReattempt('DLV999', { date: '2026-12-22', slot: 'evening' });
    assert.equal(second.ok, true);
    assert.equal(second.deduplicated, true, 'Local idempotency ledger must skip duplicate send');

    const recorded = mock.state.shipmentActions.get('DLV999') || [];
    assert.equal(recorded.length, 1, 'TMS must contain EXACTLY one re-attempt record');
  } finally {
    store.close();
    server.close();
  }
});

test('TmsClient paginates NDR feed across multiple pages', async () => {
  const app = express();
  app.use(express.json());
  const fakeNdrs = Array.from({ length: 120 }, (_, i) => ({
    ndr_id: `NDR${i}`,
    awb: `DLV${i}`,
    brand: 'boAt',
    reason_code: 'CUSTOMER_NOT_REACHABLE' as const,
    courier_remark: 'No answer',
    attempt_no: 1,
    attempted_at: new Date().toISOString(),
    payment_mode: 'COD' as const,
    cod_amount: 500,
    customer: { name: 'Test', phone: '9876543210', preferred_language: 'en' as const },
    address: { line1: '1 Main St', city: 'Pune', pincode: '411021' },
    items: [],
  }));
  const mock = createMockTmsRouter({
    errorRate500: 0,
    dropWriteResponseRate: 0,
    rateLimitPerMin: 100,
    ndrs: fakeNdrs,
  });
  app.use('/v1', mock.router);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };

  try {
    const client = new TmsClient({
      baseUrl: `http://127.0.0.1:${addr.port}`,
      apiKey: 'page-test',
      rateLimitPerMin: 100,
    });
    const all = await client.listAllNdrs({ pageSize: 50 });
    assert.equal(all.length, 120);
  } finally {
    server.close();
  }
});

test('TmsClient uses exact live sandbox API contract (GET /v1/ndr, payment-mode, opt-out, no extra awb in bodies)', async () => {
  const seen: Array<{ method: string; url: string; body: unknown }> = [];
  const sampleNdr = {
    ndr_id: 'NDR-C1',
    awb: 'DLVCONTRACT1',
    brand: 'boAt',
    reason_code: 'CUSTOMER_NOT_REACHABLE',
    courier_remark: 'No answer',
    attempt_no: 1,
    attempted_at: new Date().toISOString(),
    payment_mode: 'COD',
    cod_amount: 500,
    customer: { name: 'Test', phone: '9876543210', preferred_language: 'en' },
    address: { line1: '1 Main St', city: 'Pune', pincode: '411021' },
    items: [],
  };

  const client = new TmsClient({
    baseUrl: 'https://sandbox.example',
    apiKey: 'contract-key',
    rateLimitPerMin: 100,
    maxRetries: 0,
    fetchImpl: async (input, init) => {
      const url = String(input);
      const method = init?.method || 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      seen.push({ method, url, body });

      if (url.includes('/v1/ndr?status=open')) {
        return new Response(JSON.stringify({ items: [sampleNdr], next_page: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/v1/ndr?awb=')) {
        return new Response(JSON.stringify({ items: [sampleNdr] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });

  const list = await client.listAllNdrs({ pageSize: 50 });
  assert.equal(list.length, 1);
  assert.equal(seen[0].url, 'https://sandbox.example/v1/ndr?status=open&page=1&per_page=50');

  const single = await client.getNdrByAwb('DLVCONTRACT1');
  assert.equal(single?.awb, 'DLVCONTRACT1');
  assert.equal(seen[1].url, 'https://sandbox.example/v1/ndr?awb=DLVCONTRACT1');

  await client.scheduleReattempt('DLVCONTRACT1', { date: '2026-12-28', slot: 'evening' });
  assert.equal(seen[2].url, 'https://sandbox.example/v1/shipments/DLVCONTRACT1/reattempt');
  assert.equal('awb' in (seen[2].body as Record<string, unknown>), false);

  await client.updateAddress('DLVCONTRACT1', { line1: '2 Main St', landmark: 'Park', pincode: '411021', city: 'Pune' });
  assert.equal(seen[3].url, 'https://sandbox.example/v1/shipments/DLVCONTRACT1/address');
  assert.equal('awb' in (seen[3].body as Record<string, unknown>), false);

  await client.switchToPrepaid('DLVCONTRACT1', 500);
  assert.equal(seen[4].url, 'https://sandbox.example/v1/shipments/DLVCONTRACT1/payment-mode');
  assert.deepEqual(seen[4].body, { mode: 'prepaid' });

  await client.confirmRto('DLVCONTRACT1', 'Refused');
  assert.equal(seen[5].url, 'https://sandbox.example/v1/shipments/DLVCONTRACT1/rto');
  assert.deepEqual(seen[5].body, { reason: 'Refused' });

  await client.recordOptOut('DLVCONTRACT1', 'hash');
  assert.equal(seen[6].url, 'https://sandbox.example/v1/shipments/DLVCONTRACT1/opt-out');
  assert.deepEqual(seen[6].body, {});
});
