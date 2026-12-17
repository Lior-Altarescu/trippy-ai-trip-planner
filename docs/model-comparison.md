# OpenRouter benchmark · Paris

[README](../README.md#openrouter-benchmark) · [Case definitions and scoring](../benchmarks/compare.ts) · [Per-request results](../benchmarks/2026-12-17.json) · [Offline regression tests](evaluations.md)

On December 17, 2026, Trippy sent five requests to each of four OpenRouter models. The question was whether a first attempt could satisfy a traveler's constraints after passing the same checks used by the planner.

| OpenRouter model | Valid plans | Full matches | Median latency | Mean cost per reply |
| --- | ---: | ---: | ---: | ---: |
| `z-ai/glm-5.3-flash` | 4/5 | 4/5 | 6.56 s | $0.000721 |
| `qwen/qwen3.8-flash` | 0/5 | 0/5 | 40.66 s | $0.002260 |
| `google/gemini-2.5-flash-lite` | 3/5 | 3/5 | 1.79 s | $0.000383 |
| `openai/gpt-4.1-nano` | 5/5 | 4/5 | 2.12 s | $0.000312 |

Latency and cost cover returned replies, including invalid ones. Qwen timed out on four of five attempts, so its figures describe one reply. All other models returned five replies each. The 16 replies reported $0.009342 in total. Per-request charges for the four timeouts were unavailable.

## What counted as a match?

A **valid plan** passed the planner's structured response, venue identity, meal and scheduling checks. A **full match** also satisfied all three case checks after scheduling — stop count per day, ordered venue types and the named place or timing requirement. Timeouts and rejected plans earn no match. This measures instruction following and feasibility under estimated walking times. It does not score the appeal of a destination or the writing style.

| Case | Required itinerary | Extra constraint |
| --- | --- | --- |
| 1 | Museum → café → park | Start at The Cluny Museum |
| 2 | Two museums | Start at or after 14:00 |
| 3 | Park → café → museum | Lunch at 13:00 at the café |
| 4 | Tower → museum → café | Start at the Eiffel Tower and finish by 17:00 |
| 5 | Museum → park, then café → museum on day two | Both days start at or after 11:00 |

| Model | 1 | 2 | 3 | 4 | 5 |
| --- | --- | --- | --- | --- | --- |
| z-ai/glm-5.3-flash | pass | pass | pass | pass | invalid response |
| qwen/qwen3.8-flash | timeout | timeout | invalid schema | timeout | timeout |
| google/gemini-2.5-flash-lite | pass | rejected | pass | rejected | pass |
| openai/gpt-4.1-nano | pass | pass | pass | miss | pass |

A miss passed validation but missed a preference. Rejected and invalid responses did not produce a usable itinerary.

**Why separate validity from quality?** On case 4, GPT-4.1 Nano returned the Eiffel Tower at 08:00, Treasury of Notre Dame at 13:00 and Square Jean XXIII at 16:00. The planner accepted the timing. The scorer flagged the final park because the request called for a café.

## Method and limits

- **Inputs** — Every model saw the same ordered [34 Paris venues](../benchmarks/paris.json) from [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). No user trip data was sent. The dates were April 3–4, 2027. The first four requests covered one day.
- **Controls** — The [planner](../backend/planner.ts) used prompt version 10 and the same structured schema per case. The harness removed GLM's production reasoning override, leaving each model's default reasoning behavior. It rotated model order between cases and sent one request at a time. OpenRouter chose the provider. No retries or model corrections were counted.
- **Travel** — The harness used the routing fallback formula, multiplying straight-line distance by 1.35 and allowing 75 metres per minute. Live opening hours, route services, retrieval latency and writes to the trips table were excluded.
- **Timing** — Median wall time from dispatch to receipt of the full response, excluding database accounting. Returned but invalid replies are included. A timeout uses the planner's 45-second deadline and has no recorded response duration. The first timeout interrupted the initial run. The remaining requests resumed without repeating earlier cases.
- **Cost** — Arithmetic mean of reported OpenRouter usage costs for returned replies in USD. Unreported charges are unknown. The budget ledger keeps the full reservation on timeouts. A reservation is not a provider charge.
- **Limits** — One attempt per case in one city. Provider routing, response lengths and default reasoning settings can change both latency and price. These observations cannot establish a general model ranking. Production still uses GLM Flash.

## Reproduce the table without spending money

```sh
node benchmarks/report.mjs benchmarks/2026-12-17.json
```

## Run a new paid comparison

Configure [live development credentials](quickstart.md#connect-live-services) with a dedicated, capped OpenRouter key and the development Supabase ledger. From the repository root run the following once.

```sh
bun benchmarks/compare.ts --live
node benchmarks/report.mjs
```

This makes up to 20 paid calls, uses the shared daily spending reservation and writes the latest run to the ignored file `benchmark-results.json`. The local harness has no user session and does not consume guest or account quotas. It refuses to run in CI or on Render. It stops if budget approval or settlement fails. A fresh invocation starts over.
