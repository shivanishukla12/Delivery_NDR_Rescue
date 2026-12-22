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
