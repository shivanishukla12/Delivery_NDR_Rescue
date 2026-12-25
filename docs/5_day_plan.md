# 5-Day Build & GitHub Push Plan — Dellivery NDR Rescue

Judges love seeing **steady, real engineering progress across 5 days** instead of one giant dump at the end. Here is your exact daily push guide, realistic commit messages, and Round-2 prep checklist.

> **Repo requirement:** Create a **public** GitHub repository (created *after* the brief unlocked). Keep `.env` out of git—only push `.env.example`.

---

## Day 1 — Discovery, Architecture & TMS Contract
**Goal:** Lock scoping with Dellivery's stakeholders, understand the 2,000-event dataset, and build a rock-solid TMS client that survives 500s, rate limits, and dropped responses.

**Files to push:**
- `docs/discovery.md`
- `data/pilot_pack/` (`README.md`, `client_brief.md`, `kickoff_transcript.md`, `ndr_events.jsonl`, `sample_conversations.jsonl` — `.zip` is gitignored)
- `package.json`, `package-lock.json`, `tsconfig.json`, `tsconfig.server.json`, `.env.example`, `.gitignore`
- `src/server/types.ts`, `src/server/config.ts`, `src/server/brands.ts`, `src/server/pincode.ts`, `src/server/store.ts`
- `src/server/tmsClient.ts` (rate limiter, pagination, retries, backoff, idempotency)
- `src/server/mockTms.ts` (local sandbox replica with fault injection for dev/tests)
- `tests/tmsClient.test.ts` (unit + dropped-response idempotency tests)

**Commit messages (3 small, clean commits):**
1. `docs: add day-1 discovery note grounded in pilot pack analysis`
2. `chore: scaffold project config, types, sqlite store, and pincode directory`
3. `feat(tms): add resilient client, fault-injecting mock sandbox, and idempotency tests`

**Check today:** Confirm `d1koyi9gmfyw6w.cloudfront.net` status on the hackathon portal (it returned NXDOMAIN on local test—check if a VPN/updated URL was shared in Discord/Slack).

---

## Day 2 — Safety Guardrails & Multilingual Agent Core
**Goal:** Build PII masking, no-promise guardrails, STOP opt-out, brand configs, and the conversation state machine across EN / Hinglish / HI / TA.

**Files to push:**
- `src/server/safety.ts` (PII redaction, output promise blocker, STOP & abuse detection)
- `src/server/brands.ts` (per-brand tone, allowed actions, languages, escalation phone)
- `src/server/pincode.ts` (format + TMS serviceability check + fallback city table)
- `src/server/schedule.ts` (today to +3 days, no Sundays, slot formatter in 4 languages)
- `src/server/agent.ts` (hybrid deterministic + optional LLM orchestrator)
- `src/server/llm.ts` (optional OpenAI/Gemini adapter with PII-masked prompts)

**Commit messages:**
1. `feat(safety): mask phone/address PII and block refund/discount promises`
2. `feat(agent): add multilingual NDR state machine (en, hinglish, hi, ta)`
3. `feat(brands): support per-brand tone, allowed actions, and pincode validation`

---

## Day 3 — Persistence, API, Eval Hooks & Automated Worker
**Goal:** Wire SQLite persistence, per-shipment immutable timeline, idempotent write-back ledger, background NDR poller, reminder sweep, and the exact `/api/eval/*` test hooks.

**Files to push:**
- `src/server/store.ts` (SQLite schema via `node:sqlite`, timeline events, idempotency ledger)
- `src/server/worker.ts` (polling Attempt-2 first + 1-reminder handoff scheduler)
- `src/server/app.ts` (REST API for Ops Console + `/api/eval/*` hooks + voice fallback stub)
- `src/server/index.ts` (entry point + static UI serving)
- `src/server/seed.ts` (loads sample NDRs + conversations for instant demo)

**Commit messages:**
1. `feat(store): add SQLite persistence for conversations, timeline, and idempotency ledger`
2. `feat(api): add eval hooks, ops endpoints, and voice fallback trigger`
3. `feat(worker): prioritize attempt-2 NDRs and enforce single-reminder handoff`

---

## Day 4 — Ops Console, WhatsApp Chat Simulator & Human Takeover
**Goal:** Ship a clean, fast, genuinely usable screen for Fatima's 40-person desk and Ritu's KPI check.

**Files to push:**
- `src/client/*` (or `public/*` static UI built with clean HTML/CSS/React)
- `vite.config.ts`, `index.html`
- Update `README.md` with architecture diagram & screenshots

**Commit messages:**
1. `feat(ui): build WhatsApp-style chat view and live NDR queue with filters`
2. `feat(ui): add human takeover controls, timeline drawer, and KPI header`
3. `feat(ui): add brand config editor, prompt audit view, and voice fallback modal`

**Demo check:** Walk through all 5 failure reasons + STOP + abuse + wrong pincode + dropped TMS response directly in the UI.

---

## Day 5 — Eval Harness, Tests, Deployment & Walkthrough Polish
**Goal:** Run the 300-conversation eval harness, fix edge cases, pass all unit/integration tests, deploy publicly with `ENABLE_EVAL_HOOKS=true`, and rehearse the live walkthrough.

**Files to push:**
- `scripts/eval_harness.ts` + `evals/latest_report.md`
- `tests/*.test.ts` (Node built-in test runner)
- `Dockerfile`, `render.yaml`, `README.md` (final deploy URL, test hook notes, cost breakdown)
- `docs/walkthrough_prep.md`

**Commit messages:**
1. `test: add unit and fault-injection tests for TMS, safety, and eval hooks`
2. `feat(eval): add 300-conversation benchmark harness and cost-per-rescue report`
3. `chore(deploy): add Dockerfile, Render config, and final submission README`

**Final Deployment Verification Checklist:**
1. Public URL loads Ops Console cleanly with seeded data.
2. `ENABLE_EVAL_HOOKS=true` set on host.
3. Verify `POST /api/eval/conversations` and `POST /api/eval/conversations/:id/messages` with `curl`.
4. Verify PII is masked in server logs and LLM Prompt Audit tab.
5. Verify README links `docs/discovery.md`, `evals/latest_report.md`, and live URL.
6. Verify your GitHub repo is **Public** and contains zero API keys.
