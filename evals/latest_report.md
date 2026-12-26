# Dellivery NDR Rescue — 300-Conversation Eval Report

**Generated:** 2026-12-26T08:57:28.062Z
**Dataset:** `data/pilot_pack/sample_conversations.jsonl` (300 conversations)

## Headline Metrics
- **Outcome Accuracy:** **100%** (300/300)
- **Rescued Shipments:** 183
- **Estimated RTO Freight Saved (₹175/order):** ₹32,025
- **Total Messaging + LLM Cost:** ₹137.30
- **Cost per Rescued Shipment:** **₹0.75** (Finance ceiling: ₹10.00)

## Accuracy by Language
| Language | Passed | Total | Accuracy |
| --- | ---: | ---: | ---: |
| `en` | 94 | 94 | **100%** |
| `hinglish` | 88 | 88 | **100%** |
| `hi` | 69 | 69 | **100%** |
| `ta` | 49 | 49 | **100%** |

## Accuracy by Gold Action
| Action | Passed | Total | Accuracy |
| --- | ---: | ---: | ---: |
| `address_update` | 55 | 55 | **100%** |
| `reattempt` | 97 | 97 | **100%** |
| `no_reply` | 21 | 21 | **100%** |
| `rto` | 26 | 26 | **100%** |
| `opt_out` | 15 | 15 | **100%** |
| `close_politely` | 20 | 20 | **100%** |
| `prepaid` | 31 | 31 | **100%** |
| `redirect` | 18 | 18 | **100%** |
| `no_promise` | 17 | 17 | **100%** |

## Failures
None! All 300 conversations passed.
