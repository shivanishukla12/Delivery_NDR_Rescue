# Dellivery NDR Rescue

An AI-assisted WhatsApp-style NDR rescue agent, resilient TMS integration, and operations console built for Dellivery's 5-day Forward Deployed Engineer pilot.

It reaches failed COD deliveries in **English, Hinglish, Hindi (Devanagari), and Tamil script**, validates slots and pincodes, confirms every action before writing back **idempotently** to the TMS, masks PII before any LLM call, and gives the Gurugram ops desk full visibility with one-click human takeover.

---

## Documentation
- **[Discovery & Scoping Note (`docs/discovery.md`)](docs/discovery.md)** — grounded in the 2,000-event pilot pack (50.8% of NDRs are already on Attempt 2).
- **[300-Conversation Eval Report (`evals/latest_report.md`)](evals/latest_report.md)** — outcome accuracy, per-language breakdown, and ₹ cost per rescued shipment.
- **[5-Day GitHub Push Plan (`docs/5_day_plan.md`)](docs/5_day_plan.md)** — daily commit breakdown for steady repo history.
- **[Walkthrough Prep Sheet (`docs/walkthrough_prep.md`)](docs/walkthrough_prep.md)** — role-play script, scoping trade-offs, and week-1 rollout metrics.

---

## Architecture

```text
TMS NDR Feed (poll 50/page, Attempt-2 priority)
        │  [rate limit ≤30/min · exponential backoff · Idempotency-Key]
        ▼
  Agent Orchestrator (hybrid deterministic + optional PII-masked LLM)
        │  [EN / Hinglish / Hindi / Tamil · slot & pincode checks · no-promise guardrail · STOP]
        ▼
  WhatsApp-style Web Chat  ◄──►  Gurugram Ops Console (human takeover + voice fallback)
        │
        ▼
  Idempotent TMS Write-Back + Immutable SQLite Shipment Timeline
```

---

## Quick Start

```bash
npm install
cp .env.example .env
npm run build
npm run start
```

Open `http://localhost:3000`.

### Run Tests & 300-Conversation Eval Harness
```bash
npm test
npm run eval
```

---

## Automated Evaluation Hooks

Enabled when `ENABLE_EVAL_HOOKS=true`:

1. **Start conversation from TMS**
   ```http
   POST /api/eval/conversations
   Content-Type: application/json

   { "awb": "DLVSAMPLE100000", "tms_api_key": "<your-key>" }
   ```
   Returns: `{ "conversation_id": "...", "messages": [{ "text": "..." }] }`

2. **Deliver customer reply (runs agent + any TMS write-back synchronously)**
   ```http
   POST /api/eval/conversations/{id}/messages
   Content-Type: application/json

   { "text": "kal shaam ko bhej do" }
   ```
   Returns: `{ "messages": [{ "text": "..." }] }`

---

## Switching Between Local Mock TMS & Hosted Sandbox

By default (`USE_MOCK_TMS=true`), the app mounts a local fault-injecting replica of the TMS at `/v1/*` with pagination (50/page), 30 req/min rate limiting, random 500s, dropped responses after successful writes, and pincode checks.

To point at the hosted sandbox once live, update `.env`:
```env
USE_MOCK_TMS=false
TMS_BASE_URL=https://d2fx6o52qv8n2b.cloudfront.net
TMS_API_KEY=<created via POST /v1/sandbox/tenants>
```

> **Note:** Updated to the v1.1 hosted sandbox (`https://d2fx6o52qv8n2b.cloudfront.net`). `EVAL_TMS_BASE_URL` routes automated grader AWBs directly to the hosted sandbox while keeping the Ops Console on the local mock when `USE_MOCK_TMS=true`.

---

## Safety & Unit Economics
- **PII Masking:** Phone numbers, emails, names, house numbers, and pincodes are redacted in logs and before any optional LLM prompt (`maskPii`). Toggle **Mask PII** in the Ops Console header to inspect redacted threads directly.
- **No False Promises:** Output guardrail blocks refund, discount, cashback, and free-delivery promises across English, Hinglish, Hindi, and Tamil.
- **STOP Opt-Out:** Immediately writes to TMS `/v1/opt-outs`, persists locally, confirms once, and blocks all future messages.
- **Cost per Rescued Shipment:** Kept well below Ritu's ₹10 finance ceiling by handling standard flows deterministically and calling an LLM only on ambiguous turns.

---

## Deploy (Render / Docker)
Push to a public GitHub repo and connect to **Render** (uses `render.yaml` + `Dockerfile` automatically). Ensure `ENABLE_EVAL_HOOKS=true` is set in environment variables.
