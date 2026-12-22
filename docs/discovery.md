# Dellivery NDR Rescue — Discovery & Scoping Note

**Prepared by:** Forward Deployed Engineer (5-Day Placement)  
**Stakeholders:** Ritu Malhotra (Head of Last-Mile Ops), Karan (TMS Engineer), Fatima (NDR Desk Lead)  
**Date:** Day 1 Discovery  

---

## 1. The Problem in Numbers

About 18% of Dellivery's COD shipments fail on the first attempt. A 40-person NDR desk in Gurugram works off exported spreadsheets and manages to call only **~35%** of affected customers—often after the courier has already tagged the parcel for return-to-origin (RTO). Each RTO costs the brand **₹150–₹200** in two-way freight.

Analysis of the **2,000-event pilot pack** (`ndr_events.jsonl`, 10 D2C brands, avg COD ₹926, ₹18.5L COD value at risk, **₹3.0L–₹4.0L** freight exposure):

| Failure Reason | Count | Share | Operational Leverage |
| --- | ---: | ---: | --- |
| `CUSTOMER_NOT_REACHABLE` | 757 | 37.9% | Quick slot reschedule |
| `ADDRESS_ISSUE` | 462 | 23.1% | House no. + landmark + pincode check |
| `FUTURE_DELIVERY_REQUESTED` | 270 | 13.5% | Confirm exact day & slot (no Sundays) |
| `CUSTOMER_REFUSED` | 266 | 13.3% | Clarify order once; confirm RTO politely |
| `COD_NOT_READY` | 245 | 12.2% | Offer prepaid link (no discounts) |

**Key data insight:** **1,015 of 2,000 NDRs (50.8%) are already on Attempt 2.** These are hours away from auto-RTO and must be contacted ahead of Attempt 1 queues. Also, **613 events (30.7%) have no `preferred_language`**, so the agent must detect language dynamically from the customer's first reply (English, Hinglish, Hindi Devanagari, or Tamil script).

---

## 2. Users & Today's Workflow

- **End Customers (COD buyers across 10 cities):** Often miss calls while travelling/at work; reply in Hinglish (North), Hindi script (UP/Bihar), Tamil script (TN), or English.
- **NDR Desk Agents (40 reps, Gurugram, led by Fatima):** Download CSVs from TMS, dial manually, re-type addresses and dates into TMS, handle angry callers.
- **Operations Head (Ritu):** Tracks RTO %, desk SLA, brand churn risk, and cost per rescued shipment (finance ceiling: **≤ ₹10/rescue**).
- **TMS Engineering (Karan):** Maintains a legacy TMS with 30 req/min rate limit per key, 50/page pagination, unreliable webhooks, occasional 500s, and a history of duplicate reschedules when callers retry without `Idempotency-Key`.

**Today:** Failed attempt → Courier logs NDR → Webhook sometimes drops → Hourly/manual spreadsheet pull → Manual call (35% reach) → Manual TMS edit → Often misses next morning's run sheet.

---

## 3. Target Workflow & Pilot Metrics

**Target:** Poll NDR feed (prioritizing Attempt 2) → Reach customer on WhatsApp-style chat within 30 min → Confirm structured outcome in customer's language → Check pincode (for address fixes) → Write back idempotently to TMS → Show live timeline + takeover to Gurugram desk.

| Metric | Baseline | 4-Week Pilot Target | How We Measure |
| --- | --- | --- | --- |
| NDR contact rate | ~35% | ≥ 85% within 30 min | `contacted_at - attempted_at` |
| RTO rate (pilot brands) | 31% | **< 24%** | TMS final shipment status |
| Re-attempt success rate | ~52% | **> 70%** | Next-run delivered / rescheduled |
| Median time to resolve | Hours / next day | **< 2 hours** | `resolved_at - first_outbound_at` |
| Cost per rescued shipment | ₹25–40 (manual desk) | **< ₹10** (target < ₹2) | WhatsApp + LLM tokens / rescued |
| Duplicate reschedules | Periodic incidents | **0** | Idempotency ledger + TMS audit |
| False promise / opt-out violations | Ad-hoc incidents | **0** | Safety guardrail + STOP audit log |

---

## 4. Scope vs. Non-Scope (5-Day Pilot)

### In Scope (Day 1–5)
1. **Resilient TMS Integration:** Paginated polling (50/page), token-bucket rate limiter (≤30 req/min), exponential backoff retries, deterministic `Idempotency-Key` on all writes, pincode serviceability validation.
2. **Multilingual NDR Agent:** Reason-specific openers, English / Hinglish / Hindi (Devanagari) / Tamil script replies, slot rules (today to +3 days, no Sundays, morning/afternoon/evening), confirmation step before every TMS write, 1 reminder then ops handoff.
3. **Safety & Compliance:** PII masking (phone, full address) before any LLM prompt or log; hard guardrail blocking refund/discount/free-delivery promises; immediate `STOP` opt-out synced to TMS; polite closure on abuse.
4. **Ops Console & Timeline:** Live filterable queue, WhatsApp-style conversation view, per-shipment immutable event timeline, human takeover/release, live KPIs, and per-brand tone/action config.
5. **Eval Harness & Test Hooks:** Automated scoring on all 300 sample conversations + ₹ cost estimate; exact `/api/eval/*` endpoints behind `ENABLE_EVAL_HOOKS`.
6. **Bonus:** Pincode serviceability check, Devanagari & Tamil replies, and simulated outbound voice fallback trigger after no-reply.

### Out of Scope (Defer to Post-Pilot)
- Live Meta WhatsApp Business API template approval & BSP billing contract (web chat simulator mirrors the exact UX and contract).
- Real payment gateway checkout / webhook settlement (we trigger TMS's prepaid link endpoint).
- Live Exotel/Twilio PSTN voice carrier provisioning (webhook & script stub provided; manual trigger in console).
- Automated courier route re-sequencing or hub capacity forecasting.
- Full RBAC/SSO across 2,000 D2C brands (single ops-desk view + brand config table for pilot).

---

## 5. Key Risks & Mitigations

| Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- |
| Duplicate re-attempt on dropped TMS write response | High | High (courier penalty) | Deterministic `Idempotency-Key` = SHA-256(`awb:action:canonical_payload`); write-ahead local ledger before sending. |
| Brand billed for unauthorized discount promise | Medium | High | Deterministic output guardrail blocks refund/discount/cashback language in EN/HI/Hinglish/TA before send. |
| PII leaked to third-party LLM logs | Medium | High (legal) | Regex + entity redactor strips phone numbers, house numbers, emails before LLM call; ops UI exposes masked prompt audit. |
| Customer submits wrong/unserviceable pincode | High | Medium | Validate 6-digit format and call TMS pincode check *before* confirming or updating address. |
| Customer spam / DND complaints | Medium | High | Strict max 1 reminder; instant `STOP` handling writes to TMS opt-out and locks thread locally. |
| Cost exceeds ₹10/rescue with LLM-heavy flow | Medium | Medium | Hybrid routing: deterministic parser handles ~85% of standard turns at ₹0 LLM cost; LLM fallback only for ambiguous turns. |

---

## 6. Week-1 Live Rollout Plan (What We Measure First)

Start with **2 pilot brands** (~10% of daily NDR volume, Attempt 2 first) running alongside 4 shadow reps from Fatima's desk:
1. **Delivery correctness:** Sample 50 random rescheduled AWBs daily against courier run-sheets (target: 0 wrong slots, 0 duplicates).
2. **Failure funnel:** Track drop-off at opener → reply → confirmation → TMS write-back → courier delivered.
3. **Human takeover rate:** Why did Fatima's team intervene? Feed top 5 failure patterns back into evals every evening.
4. **Safety audit:** Review 100% of `no_promise`, `close_politely`, and `opt_out` threads plus automated PII-leak scans on logs.
5. **Unit economics:** Measure actual WhatsApp template + LLM token spend per rescued parcel vs. ₹175 avg RTO saved.
