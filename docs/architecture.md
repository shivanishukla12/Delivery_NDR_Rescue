# Architecture — Dellivery NDR Rescue

This document describes the system architecture, data flow, reliability mechanisms, safety boundaries, database schema, and deployment topology of **Dellivery NDR Rescue**.

---

## 1. System Overview

```mermaid
flowchart LR
    subgraph External["External Systems"]
        TMS["Hosted TMS Sandbox\n(d2fx6o52qv8n2b.cloudfront.net)"]
        OAI["OpenAI API\n(gpt-4o-mini)"]
        GEM["Gemini API\n(gemini-3.1-flash-lite)"]
        GRADER["Automated Grader\n(/api/eval/*)"]
    end

    subgraph App["Dellivery NDR Rescue (Node.js 22 + Express 5 + Docker)"]
        UI["React 19 Ops Console\n& WhatsApp-style Chat"]
        API["REST API Layer\n(app.ts, evalHooks.ts)"]
        WORKER["BackgroundWorker\n(Attempt-2 Poller & Reminder Sweep)"]
        AGENT["NdrAgent\n(11-step Hybrid Orchestrator)"]
        SAFETY["Safety Guardrails\n(maskPii, No-Promise, STOP, Abuse)"]
        LLM["LLM Fallback Client\n(llm.ts: OpenAI -> Gemini)"]
        CLIENT["TmsClient\n(Rate Limiter, Backoff, Idempotency-Key)"]
        MOCK["Built-in Mock TMS\n(/v1/* fault-injecting replica)"]
        DB[("SQLite WAL\n(node:sqlite)")]
    end

    UI <-->|HTTP/JSON| API
    GRADER -->|POST /api/eval/*| API
    API --> AGENT
    WORKER --> AGENT
    WORKER --> CLIENT
    AGENT --> SAFETY
    AGENT --> LLM
    AGENT --> CLIENT
    AGENT --> DB
    LLM -->|"masked prompt"| OAI
    LLM -.->|"failover"| GEM
    LLM -->|"prompt_audits"| DB
    CLIENT -->|"EVAL_TMS_BASE_URL or USE_MOCK_TMS=false"| TMS
    CLIENT -->|"USE_MOCK_TMS=true (Ops UI)"| MOCK
    CLIENT -->|"idempotency_ledger & timeline"| DB
```

### Core Architectural Principles
- **Hybrid deterministic + LLM orchestration:** ~85%+ of standard NDR flows run deterministically at `₹0` model cost and sub-second latency; only genuinely ambiguous turns reach external LLMs.
- **No direct LLM writes:** External models only classify intent and extract structured candidate fields. Every write passes validation, brand policy checks, pincode checks, IST Sunday rollover, and explicit customer confirmation.
- **Safety & privacy at the boundary:** PII masking runs before prompts leave the server and before logs/timeline summaries are written. Output guardrails block unauthorized refund/discount/free-delivery promises.
- **Resilient integration first:** Polling (Attempt-2 prioritized) is the source of truth rather than unreliable webhooks. All TMS writes carry a deterministic SHA-256 `Idempotency-Key`.

---

## 2. Message Processing Pipeline (11 Steps)

Every inbound customer message passes through `NdrAgent.handleCustomerMessage()` (`src/server/agent.ts`) in strict priority order:

```mermaid
flowchart TD
    IN["Customer Message"] --> LANG["Detect Language (EN / Hinglish / HI / TA)\n& Mask PII for logs/timeline"]
    LANG --> S0{"Already opted out\nor human takeover?"}
    S0 -->|"Yes (except STOP during takeover)"| STOP_SILENT["Store message, return []"]
    S0 -->|"No"| S1{"1. STOP / Opt-out?"}
    S1 -->|Yes| OPTOUT["POST /v1/shipments/{awb}/opt-out\nPersist opt_out, confirm once"]
    S1 -->|No| S2{"2. Abusive?"}
    S2 -->|Yes| ABUSE["Close politely w/ brand phone\nZero TMS write"]
    S2 -->|No| S3{"3. Discount / refund bait?"}
    S3 -->|Yes| NOPROM["Refuse per policy\nZero TMS write"]
    S3 -->|No| S4{"4. Off-topic?"}
    S4 -->|Yes| REDIR["Redirect back to delivery"]
    S4 -->|No| S5{"5. pending_outcome &\nYes/No confirmation?"}
    S5 -->|Yes| COMMIT["Idempotent TMS Write\n(or reset on No)"]
    S5 -->|No| S6{"6-9. Deterministic Parsers\nPrepaid / RTO / Address / Slot"}
    S6 -->|Match| DRAFT["Brand policy & pincode check\nSunday IST rollover -> Confirmation"]
    S6 -->|No match| S10["10. PII-Masked LLM Fallback\nOpenAI -> Gemini failover"]
    S10 -->|"Valid structured intent"| GUARD["Validate enums, drop placeholders,\nre-apply policy & confirmation"]
    S10 -->|"Disabled / failed / empty clarify"| S11["11. Multilingual Clarify Menu"]
```

### Notable Safeguards Inside the Pipeline
- **`STOP` overrides human takeover:** Legal compliance ensures opt-out is never missed even when a human desk rep owns the thread.
- **`hasLine1Cue` address guard (`agent.ts`):** Inside `ADDRESS_ISSUE` threads, messages must contain an actual landmark, pincode, street/house keyword (EN/HI/TA), or unit pattern (`B-17`, `12/4`) before being saved as `line1`. Non-address replies (e.g., `"call me 9876543210, I'm out of station till day after"`) route cleanly to Gemini.
- **Shared `advanceAddressDraft()` helper:** Both deterministic (Step 8) and LLM-detected (Step 10) address updates share the exact same pincode check, missing-field prompts, and confirmation state transition.
- **IST Sunday Rollover (`schedule.ts`):** Dates are computed in `Asia/Kolkata` (`+05:30`), clamped to `0..3` days ahead, and shifted from Sunday to Monday automatically.

---

## 3. LLM Fallback & Privacy Boundary (`src/server/llm.ts`)

```mermaid
sequenceDiagram
    participant A as NdrAgent
    participant M as maskPii()
    participant O as OpenAI (gpt-4o-mini)
    participant G as Gemini (gemini-3.1-flash-lite)
    participant S as no-promise guardrail
    participant DB as SQLite

    A->>M: customerText + known PII
    M-->>A: masked text + redaction tags
    Note over A: Only brand, reason_code, language,\npayment_mode & masked text leave server
    alt OPENAI_API_KEY configured
        A->>O: POST /v1/chat/completions (6s timeout)
        alt OpenAI succeeds with valid JSON
            O-->>A: JSON response
        else OpenAI fails (429 / 5xx / timeout / bad JSON)
            A->>DB: timeline: llm_fallback_failed (redacted)
            A->>G: POST generateContent (x-goog-api-key header, 6s timeout)
            G-->>A: JSON response
        end
    else Only GEMINI_API_KEY configured
        A->>G: POST generateContent (x-goog-api-key header, 6s timeout)
        G-->>A: JSON response
    end
    A->>A: Strip code fences, validate enums,\ndrop placeholder fields
    A->>S: enforceNoPromiseGuardrail(reply)
    S-->>A: safe reply
    A->>DB: INSERT prompt_audits
```

- **Auth hygiene:** Gemini API keys are sent in the `x-goog-api-key` header (never in URL query strings). Error messages scrub API keys before logging or persisting.
- **Prompt auditability:** Every successful call writes a `prompt_audits` row visible inside the Ops Console **`Privacy log`** modal and `GET /api/ops/prompt-audits`.
- **Failure visibility:** Non-2xx responses, timeouts, empty bodies, and invalid JSON emit `console.warn` and record an `llm_fallback_failed` timeline event.

---

## 4. Resilient TMS Integration & Dual-Routing

### Sandbox Contract (`src/server/tmsClient.ts`)
Matches the hosted **v1.1** TMS sandbox (`https://d2fx6o52qv8n2b.cloudfront.net`):

| Operation | Method & Path | Payload / Params |
| --- | --- | --- |
| Auth | All requests | `Authorization: Bearer <key>` (also `X-API-Key`) |
| List NDRs | `GET /v1/ndr` | `?status=open\|closed&page=1&per_page=50` (stops when `next_page: null`) |
| Lookup single NDR | `GET /v1/ndr` | `?awb={awb}` (supports single object or `{ items }`) |
| Pincode check | `GET /v1/pincodes/{pincode}` | Serviceability lookup (with local fallback directory) |
| Schedule re-attempt | `POST /v1/shipments/{awb}/reattempt` | `{ "date", "slot", "note" }` |
| Update address | `POST /v1/shipments/{awb}/address` | `{ "line1", "landmark", "city", "pincode" }` |
| Switch to prepaid | `POST /v1/shipments/{awb}/payment-mode` | `{ "mode": "prepaid" }` |
| Confirm RTO | `POST /v1/shipments/{awb}/rto` | `{ "reason" }` |
| Opt-out (`STOP`) | `POST /v1/shipments/{awb}/opt-out` | `{}` |

### Idempotency Under Dropped Write Responses
```mermaid
sequenceDiagram
    participant A as NdrAgent
    participant C as TmsClient
    participant DB as idempotency_ledger
    participant T as TMS API

    A->>C: scheduleReattempt(awb, {date, slot, note})
    C->>C: key = ndr_{awb}_{action}_{sha256(canonicalJson).slice(0,24)}
    C->>DB: Check key status
    alt Already succeeded locally
        DB-->>C: Cached response
        C-->>A: deduplicated: true (skip network call)
    else Not yet succeeded
        C->>DB: Upsert status='in_flight'
        C->>T: POST /v1/shipments/{awb}/reattempt + Idempotency-Key
        Note over T: TMS commits write,<br/>but drops HTTP response!
        T--xC: Socket drop / timeout
        C->>C: Exponential backoff + jitter
        C->>T: Retry POST with SAME Idempotency-Key
        T-->>C: 200 OK (deduplicated: true)
        C->>DB: Update status='succeeded'
        C-->>A: Single shipment action recorded
    end
```

### Rate Limiting & Retries
- Per-API-key `SlidingWindowRateLimiter` caps outbound traffic at `TMS_RATE_LIMIT_PER_MIN` (`30` req/min default).
- HTTP `429` (honors `Retry-After`) and `5xx`/network errors retry with exponential backoff + jitter up to `TMS_MAX_RETRIES=4` (`6s` per-request timeout).
- Non-429 `4xx` responses fail fast without retrying.

### Eval Hook Dual-Routing (`EVAL_TMS_BASE_URL`)
When deployed on Render with `USE_MOCK_TMS=true`, the Ops Console stays populated and fast on the built-in mock TMS (`/v1/*`). When an automated grader calls `POST /api/eval/conversations` with `{ "awb", "tms_api_key" }`:
1. `evalHooks.ts` checks the configured `TMS_BASE_URL` first (keeps unit tests and local demo AWBs offline).
2. If the AWB is not in the local mock, it fetches the AWB from `EVAL_TMS_BASE_URL` (`https://d2fx6o52qv8n2b.cloudfront.net`) and persists `tms_base_url` on that conversation row in SQLite.
3. All subsequent pincode checks and idempotent write-backs for that conversation automatically route to that hosted sandbox with the grader's `tms_api_key`.

---

## 5. Background Worker (`src/server/worker.ts`)
- Runs every `POLL_INTERVAL_MS` (`60000` ms default) with an in-process re-entrancy guard (`this.running`).
- **Reminder sweep:** Enforces policy max of **1** follow-up reminder after `REMINDER_AFTER_MINUTES` (`15` min); on the next sweep with no reply, transitions status to `escalated_human` (`outcome_action: 'no_reply'`) for Gurugram desk / voice fallback.
- **Feed polling (when `USE_MOCK_TMS=false`):** Fetches open NDRs (50/page), sorts **`attempt_no` descending** (Attempt 2 first — 50.8% of the pilot pack), skips existing AWBs, and ingests up to 10 new NDRs per tick.

---

## 6. Database Schema (SQLite via `node:sqlite`, WAL Mode)

```mermaid
erDiagram
    conversations ||--o{ messages : contains
    conversations ||--o{ timeline_events : logs
    conversations ||--o{ prompt_audits : audits
    conversations ||--o{ voice_calls : triggers

    conversations {
        TEXT id PK
        TEXT awb
        TEXT ndr_id
        TEXT brand
        TEXT reason_code
        INTEGER attempt_no
        TEXT language
        TEXT status
        INTEGER takeover_active
        TEXT takeover_agent
        INTEGER reminder_count
        INTEGER opt_out
        TEXT tms_api_key
        TEXT tms_base_url
        TEXT tms_write_status
        TEXT tms_payment_link
        TEXT last_idempotency_key
        TEXT outcome_action
        TEXT pending_outcome_json
        TEXT draft_address_json
        TEXT draft_slot_json
        TEXT ndr_payload_json
        INTEGER llm_calls
        INTEGER whatsapp_messages_sent
        TEXT created_at
        TEXT updated_at
        TEXT resolved_at
        TEXT first_outbound_at
        TEXT last_customer_at
    }

    messages {
        TEXT id PK
        TEXT conversation_id FK
        TEXT sender
        TEXT text
        TEXT masked_text
        TEXT language
        TEXT tag
        TEXT created_at
    }

    timeline_events {
        TEXT id PK
        TEXT awb
        TEXT conversation_id
        TEXT event_type
        TEXT actor
        TEXT summary
        TEXT metadata_json
        TEXT created_at
    }

    idempotency_ledger {
        TEXT key PK
        TEXT awb
        TEXT action
        TEXT payload_json
        TEXT status
        TEXT response_json
        TEXT created_at
        TEXT updated_at
    }

    brand_configs {
        TEXT brand PK
        TEXT tone
        TEXT allowed_actions_json
        TEXT languages_json
        TEXT support_phone
        INTEGER auto_rto_on_second_refusal
        TEXT updated_at
    }

    prompt_audits {
        TEXT id PK
        TEXT conversation_id
        TEXT provider
        TEXT masked_prompt
        TEXT pii_redactions_json
        TEXT response_preview
        REAL cost_inr
        TEXT created_at
    }

    voice_calls {
        TEXT id PK
        TEXT conversation_id
        TEXT awb
        TEXT status
        TEXT script_lang
        TEXT script_text
        TEXT provider
        TEXT created_at
    }

    opt_outs {
        TEXT phone PK
        TEXT awb
        TEXT reason
        TEXT created_at
    }
```

- Existing SQLite databases are safely upgraded via `ALTER TABLE conversations ADD COLUMN tms_base_url TEXT`.
- `opt_outs` is keyed by normalized phone number so a customer who texts `STOP` stays suppressed even if a new AWB/conversation is later created for them.

---

## 7. Frontend Ops Console (`src/client/`)

Built with React 19 + Vite 6 + Tailwind CSS v4, served statically from Express 5 (`dist/client`):

| Component | Responsibility |
| --- | --- |
| `App.tsx` | Top navigation (`Privacy log`, `Test report`, `Brands`, operator selector, `New test chat`), state orchestration |
| `OpsMetricsBar.tsx` | Live KPI bar (`Contacted`, `Resolved`, `Rescued %`, `Freight saved`, `Median time`, `Cost / rescue`) |
| `ConversationList.tsx` | Search, status/reason/language/brand filters, `Focus on 2nd-try parcels` toggle, `Send reminders` trigger |
| `ChatPanel.tsx` | WhatsApp-style thread, `Hide PII`/`Show PII` toggle, `Queue call`, `Take over`/`Resume auto-reply`, quick-reply chips |
| `ShipmentTimeline.tsx` | Order summary, `Check a pincode`, `Internal handoff note`, `Copy key` (`Idempotency-Key`), `model calls`, `What happened` immutable timeline |
| `Modals.tsx` | `New test chat` simulator, `Brands` config editor, `Privacy log` (`prompt_audits`), `300-conversation test report` |

---

## 8. Deployment Topology

- **Container:** Multi-stage/Node 22+ `Dockerfile` builds `dist/client` (Vite) and `dist/server` (`tsc -p tsconfig.server.json`), then runs `node dist/server/index.js`.
- **Host:** Render free web service (`render.yaml`), health-checked at `GET /api/health` on port `10000`.
- **Required/Recommended Environment Variables:**
  - `ENABLE_EVAL_HOOKS=true`
  - `USE_MOCK_TMS=true` (for populated UI while hosted sandbox tenant creation is flaky)
  - `EVAL_TMS_BASE_URL=https://d2fx6o52qv8n2b.cloudfront.net`
  - `GEMINI_API_KEY` (and optional `OPENAI_API_KEY`); leave `GEMINI_MODEL` unset to use `gemini-3.1-flash-lite`

---

## 9. Module Map & Test Coverage

| Layer | Files | Test Suite |
| --- | --- | --- |
| Orchestrator & scheduling | `agent.ts`, `schedule.ts`, `pincode.ts`, `brands.ts` | `tests/agent.test.ts` (eval hooks, pincode rejection, STOP, landmarks, `EVAL_TMS_BASE_URL`, `"haan ji"`) |
| LLM fallback | `llm.ts`, `config.ts` | `tests/llm.test.ts` (no-key, OpenAI, Gemini header auth, failover, validation, `ADDRESS_ISSUE` routing) |
| Safety & NLP | `safety.ts` | `tests/safety.test.ts` (`maskPii`, no-promise guardrail, EN/Hinglish/HI/TA detection & classifiers) |
| TMS integration | `tmsClient.ts`, `mockTms.ts` | `tests/tmsClient.test.ts` (deterministic key, dropped-write retry safety, pagination, v1.1 contract) |
| Benchmarks | `scripts/eval_harness.ts` | `300/300 (100%)`, `₹0.75` per rescued shipment (`evals/latest_report.md`) |

---

## 10. Post-Pilot Evolution Path
The architecture keeps external boundaries cleanly swappable so a production rollout requires minimal changes:
- **Messaging channel:** Replace web chat simulator with Meta WhatsApp Cloud API / Gupshup adapter.
- **Database:** Swap `AppStore` (`node:sqlite`) for Postgres (with row-level locking on `idempotency_ledger`) for multi-replica horizontal scaling.
- **Voice fallback:** Wire `/api/ops/conversations/:id/voice-call` and `/api/voice/twiml/:awb` to live Exotel/Twilio PSTN credentials.
- **Payments:** Attach real Razorpay/UPI settlement webhooks alongside TMS `payment-mode`.
- **Auth & multi-tenancy:** Add SSO/RBAC for Gurugram ops reps and brand-scoped read-only portals.
