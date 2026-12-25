# Round-2 Walkthrough Prep Sheet

Use this sheet right before your interview/demo with the judges.

---

## 1. Role-Play: Explaining a Wrong Reschedule to Ritu (Ops Head)

**Scenario:** A courier showed up on Tuesday morning for an order the customer thought was rescheduled to Wednesday evening (or got the shipment twice).

**How to respond (calm, accountable, data-first):**
> "Ritu, you're right to flag this—a wrong reschedule costs courier trust and brand churn. Here's how I'm handling it right now:
>
> 1. **Immediate fix (next 15 min):** We pull the shipment's immutable timeline—we have every raw customer message, the exact slot we confirmed back, the timestamp, and the `Idempotency-Key` sent to the TMS. We apologize to the customer, re-confirm the right slot, and update the TMS once.
> 2. **Root-cause bucket (within 1 hour):** With the timeline, we immediately know whether it was **(a)** a misread phrasing (e.g. 'parso' near midnight IST or Sunday rollover), **(b)** a customer changing their mind after confirmation, **(c)** a TMS retry without idempotency, or **(d)** courier run-sheet sync lag.
> 3. **Systemic guard (same day):** If it's our parser, we add that exact transcript to our 300-conversation regression harness before deploying a fix. If it's ambiguity, we lower our auto-write confidence threshold so borderline date phrases route to Fatima's desk instead of guessing.
> 4. **Close the loop:** I'll send you a 3-line summary by EOD: what happened, how many other AWBs in the last 24 hours share the pattern, and the regression test we added."

---

## 2. Scoping Trade-Offs (Why You Built This & Cut That)

- **Attempt 2 first over Attempt 1:** 50.8% of the pilot dataset is already on Attempt 2—one miss away from a ₹150–₹200 RTO.
- **Hybrid deterministic + LLM over pure LLM:** Keeps cost **well under ₹10/rescue** (target < ₹2/rescue), eliminates hallucinations on critical rules (no Sundays, 6-digit pincodes, zero discount promises), and gives sub-second response times. LLM only runs as a fallback on messy/unseen turns with PII stripped first.
- **Explicit confirmation step before every TMS write:** Adds one turn, but prevents wrong reschedules and bogus RTOs from misheard phrases like "parso" or "cancel".
- **Web WhatsApp simulator over Meta BSP approval:** Live Meta templates take days to approve; the channel adapter is cleanly decoupled so swapping in WhatsApp Cloud API / Gupshup later is one file change.
- **Polling over webhooks as source of truth:** Karan flagged that webhooks drop events, so we poll with a token-bucket limiter (≤30 req/min) and leave webhooks as an optional fast-path hint.

---

## 3. What You Would Measure in Week 1 of a Real Rollout

- **Contact & Read Rate:** % of Attempt-2 NDRs messaged within 30 min (target ≥ 85%).
- **Confirmation-to-Write Accuracy:** Manual audit of 50 random rescheduled AWBs vs. actual courier run-sheet (target: 0 wrong slots, 0 duplicates).
- **Rescued % & Re-attempt Success:** % moved from NDR → Delivered (pilot target > 70%) and brand RTO trend (31% → < 24%).
- **Human Takeover Rate & Reasons:** Top 5 triggers causing Fatima's desk to intervene—fed back into evals nightly.
- **Safety Exceptions:** 100% audit of `opt_out`, `no_promise`, and `close_politely` threads + automated log check for raw phone/address strings.
- **Actual ₹ Cost per Rescued Shipment:** Meta utility/template cost + LLM token spend ÷ successfully delivered rescues (keep well under ₹10).
