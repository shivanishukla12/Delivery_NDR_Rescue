import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { lookupLocalPincode } from './pincode.js';
import type { NdrEvent } from './types.js';

export interface MockTmsState {
  tenants: Set<string>;
  ndrs: NdrEvent[];
  shipmentActions: Map<string, Array<{ action: string; payload: Record<string, unknown>; idempotency_key: string; created_at: string }>>;
  idempotencyResponses: Map<string, Record<string, unknown>>;
  optOuts: Set<string>;
  requestsByTenant: Map<string, number[]>;
  // Fault injection controls for testing & live demo
  errorRate500: number;
  dropWriteResponseRate: number;
  rateLimitPerMin: number;
  droppedKeysOnce: Set<string>;
}

function loadPilotNdrs(): NdrEvent[] {
  const filePath = path.resolve(process.cwd(), 'data', 'pilot_pack', 'ndr_events.jsonl');
  if (!fs.existsSync(filePath)) return [];
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/).filter(Boolean);
  return lines.map((l) => JSON.parse(l) as NdrEvent);
}

export function createMockTmsRouter(options?: {
  errorRate500?: number;
  dropWriteResponseRate?: number;
  rateLimitPerMin?: number;
  ndrs?: NdrEvent[];
}): { router: express.Router; state: MockTmsState } {
  const router = express.Router();
  const state: MockTmsState = {
    tenants: new Set(['demo-tenant-key', 'eval-key']),
    ndrs: options?.ndrs ?? loadPilotNdrs(),
    shipmentActions: new Map(),
    idempotencyResponses: new Map(),
    optOuts: new Set(),
    requestsByTenant: new Map(),
    errorRate500: options?.errorRate500 ?? 0.08,
    dropWriteResponseRate: options?.dropWriteResponseRate ?? 0.12,
    rateLimitPerMin: options?.rateLimitPerMin ?? 30,
    droppedKeysOnce: new Set(),
  };

  function recordAction(awb: string, action: string, payload: Record<string, unknown>, key: string) {
    const list = state.shipmentActions.get(awb) || [];
    list.push({ action, payload, idempotency_key: key, created_at: new Date().toISOString() });
    state.shipmentActions.set(awb, list);
  }

  function extractKey(req: express.Request): string {
    const direct = req.header('x-api-key');
    if (direct) return direct;
    const auth = req.header('authorization') || '';
    if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
    return '';
  }

  // Create sandbox tenant key (matches real TMS contract)
  router.post('/sandbox/tenants', (_req, res) => {
    const apiKey = `dlv_${crypto.randomBytes(12).toString('hex')}`;
    state.tenants.add(apiKey);
    res.status(201).json({ api_key: apiKey, rate_limit_per_min: state.rateLimitPerMin, note: 'Local mock TMS tenant created' });
  });

  // Expose simulated fault-injection status (handy for demo & tests)
  router.get('/sandbox/state', (_req, res) => {
    res.json({
      total_ndrs: state.ndrs.length,
      error_rate_500: state.errorRate500,
      drop_write_response_rate: state.dropWriteResponseRate,
      actions_recorded: Array.from(state.shipmentActions.entries()).map(([awb, actions]) => ({ awb, actions })),
      opt_outs: Array.from(state.optOuts),
    });
  });

  // Middleware: auth, rate limiting, random 500s
  router.use((req, res, next) => {
    const key = extractKey(req);
    if (!key) {
      res.status(401).json({ error: 'Missing X-API-Key header' });
      return;
    }
    // Auto-accept keys for frictionless local evaluation
    state.tenants.add(key);

    const now = Date.now();
    const hits = (state.requestsByTenant.get(key) || []).filter((t) => now - t < 60_000);
    if (hits.length >= state.rateLimitPerMin) {
      res.setHeader('Retry-After', '2');
      res.status(429).json({ error: 'Rate limit exceeded (30 req/min)' });
      return;
    }
    hits.push(now);
    state.requestsByTenant.set(key, hits);

    if (state.errorRate500 > 0 && Math.random() < state.errorRate500) {
      res.status(500).json({ error: 'Injected transient TMS 500 error' });
      return;
    }
    next();
  });

  // Live sandbox contract: GET /v1/ndr?status=open&page=1&per_page=50 or GET /v1/ndr?awb={awb}
  router.get('/ndr', (req, res) => {
    const awbQuery = req.query.awb ? String(req.query.awb).trim() : '';
    if (awbQuery) {
      const found = state.ndrs.find((n) => n.awb === awbQuery || n.ndr_id === awbQuery);
      if (!found) {
        res.status(404).json({ error: `NDR not found for AWB ${awbQuery}` });
        return;
      }
      res.json(found);
      return;
    }

    const page = Math.max(1, Number(req.query.page) || 1);
    const perPage = Math.min(50, Math.max(1, Number(req.query.per_page || req.query.page_size) || 50));
    const start = (page - 1) * perPage;
    const items = state.ndrs.slice(start, start + perPage);
    const hasMore = start + perPage < state.ndrs.length;
    res.json({
      items,
      page,
      per_page: perPage,
      total: state.ndrs.length,
      has_more: hasMore,
      next_page: hasMore ? page + 1 : null,
    });
  });

  // Legacy alias kept for compatibility
  router.get('/ndrs', (req, res) => {
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(50, Math.max(1, Number(req.query.per_page || req.query.page_size) || 50));
    const start = (page - 1) * pageSize;
    const items = state.ndrs.slice(start, start + pageSize);
    const hasMore = start + pageSize < state.ndrs.length;
    res.json({
      items,
      page,
      page_size: pageSize,
      per_page: pageSize,
      total: state.ndrs.length,
      has_more: hasMore,
      next_page: hasMore ? page + 1 : null,
    });
  });

  router.get('/ndrs/:awb', (req, res) => {
    const found = state.ndrs.find((n) => n.awb === req.params.awb || n.ndr_id === req.params.awb);
    if (!found) {
      res.status(404).json({ error: `NDR not found for AWB ${req.params.awb}` });
      return;
    }
    res.json(found);
  });

  // Inspect shipment state & recorded actions (GET /v1/shipments/:awb)
  router.get('/shipments/:awb', (req, res) => {
    const awb = req.params.awb;
    const found = state.ndrs.find((n) => n.awb === awb || n.ndr_id === awb);
    const actions = state.shipmentActions.get(awb) || [];
    if (!found && actions.length === 0) {
      res.status(404).json({ error: `Shipment not found for AWB ${awb}` });
      return;
    }
    const optedOut = state.optOuts.has(awb) || actions.some((a) => a.action === 'opt_out');
    const latestPrepaid = actions.some((a) => a.action === 'prepaid');
    const latestRto = actions.some((a) => a.action === 'rto');
    res.json({
      awb,
      ndr: found || null,
      payment_mode: latestPrepaid ? 'PREPAID' : found?.payment_mode || 'COD',
      status: latestRto ? 'RTO_INITIATED' : found ? 'OPEN_NDR' : 'UPDATED',
      opted_out: optedOut,
      actions,
    });
  });

  router.get('/pincodes/:pincode', (req, res) => {
    const info = lookupLocalPincode(req.params.pincode);
    res.json(info);
  });

  function handleWrite(
    req: express.Request,
    res: express.Response,
    action: string,
    extra: (awb: string, body: Record<string, unknown>) => Record<string, unknown>,
  ) {
    const rawParam = Array.isArray(req.params.awb) ? req.params.awb[0] : req.params.awb;
    const awb = rawParam || String(req.body?.awb || 'UNKNOWN');
    const idemKey = req.header('idempotency-key') || '';
    if (idemKey && state.idempotencyResponses.has(idemKey)) {
      const saved = state.idempotencyResponses.get(idemKey)!;
      res.status(200).json({ ...saved, deduplicated: true });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const responsePayload: Record<string, unknown> = {
      ok: true,
      awb,
      action,
      status: 'updated',
      deduplicated: false,
      ...extra(awb, body),
    };

    recordAction(awb, action, body, idemKey || `NO_KEY_${crypto.randomUUID().slice(0, 6)}`);
    if (idemKey) {
      state.idempotencyResponses.set(idemKey, responsePayload);
    }

    // Simulate the nasty real-world bug: write SUCCEEDED in TMS, but HTTP response dropped!
    if (
      idemKey &&
      state.dropWriteResponseRate > 0 &&
      !state.droppedKeysOnce.has(idemKey) &&
      Math.random() < state.dropWriteResponseRate
    ) {
      state.droppedKeysOnce.add(idemKey);
      req.socket.destroy();
      return;
    }

    res.status(200).json(responsePayload);
  }

  router.post('/shipments/:awb/reattempt', (req, res) => {
    handleWrite(req, res, 'reattempt', (_awb, body) => ({
      scheduled_date: body.date,
      slot: body.slot,
    }));
  });

  router.post('/shipments/:awb/address', (req, res) => {
    const pin = String(req.body?.pincode || '');
    const info = lookupLocalPincode(pin);
    if (!info.serviceable) {
      res.status(422).json({ error: info.reason || 'Unserviceable pincode', pincode: pin });
      return;
    }
    handleWrite(req, res, 'address_update', (_awb, body) => ({
      address: body,
      hub: info.hub,
    }));
  });

  router.post('/shipments/:awb/payment-mode', (req, res) => {
    handleWrite(req, res, 'prepaid', (awb, body) => ({
      payment_mode: String(body.mode || 'prepaid').toUpperCase(),
      payment_link: `https://pay.dellivery.in/upi/${awb}`,
    }));
  });

  router.post('/shipments/:awb/prepaid', (req, res) => {
    handleWrite(req, res, 'prepaid', (awb, body) => ({
      payment_mode: 'PREPAID',
      payment_link: `https://pay.dellivery.in/upi/${awb}?amt=${body.amount || 0}`,
    }));
  });

  router.post('/shipments/:awb/rto', (req, res) => {
    handleWrite(req, res, 'rto', () => ({ shipment_status: 'RTO_INITIATED' }));
  });

  router.post('/shipments/:awb/opt-out', (req, res) => {
    const awb = req.params.awb;
    if (awb) state.optOuts.add(awb);
    handleWrite(req, res, 'opt_out', () => ({ opted_out: true }));
  });

  router.post('/opt-outs', (req, res) => {
    const ref = String(req.body?.phone_ref || req.body?.awb || '');
    if (ref) state.optOuts.add(ref);
    handleWrite(req, res, 'opt_out', () => ({ opted_out: true }));
  });

  return { router, state };
}
