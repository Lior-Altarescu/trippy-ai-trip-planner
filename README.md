# Trippy · AI trip planner

[![Tests](https://github.com/Lior-Altarescu/trippy-ai-trip-planner/actions/workflows/tests.yml/badge.svg?branch=main&event=push)](https://github.com/Lior-Altarescu/trippy-ai-trip-planner/actions/workflows/tests.yml?query=branch%3Amain)
[![AI evals](https://github.com/Lior-Altarescu/trippy-ai-trip-planner/actions/workflows/evals.yml/badge.svg?branch=main&event=push)](https://github.com/Lior-Altarescu/trippy-ai-trip-planner/actions/workflows/evals.yml?query=branch%3Amain)

[Live demo](https://trippy-ai-trip-planner.vercel.app/) · [Model comparison](#openrouter-benchmark) · [Latest AI evals](https://github.com/Lior-Altarescu/trippy-ai-trip-planner/actions/workflows/evals.yml) · [Developer guide](docs/development.md)

Trippy turns a typed or spoken request into a walking itinerary. A language model picks from mapped places. TypeScript checks the IDs, visit times and walking gaps before saving. Pin a favorite, replan an afternoon or copy the trip to Google Calendar.

> Try Paris for one day. “Start at the Cluny Museum, stop for coffee, then find a quiet park.”

![Sample Paris itinerary with the Cluny Museum, Kozy and Square Samuel Paty linked by two walks on the map](docs/paris.jpg)

## Run locally without API keys

Install [Bun](https://bun.sh/), Node.js 24 and pnpm 10. From the repository root, run `pnpm install --frozen-lockfile` and then `pnpm demo`. In a second terminal, run `pnpm web` and open [localhost:5173](http://127.0.0.1:5173/). The demo uses sample activities and in-memory storage.

## OpenRouter benchmark

**GPT-4.1 Nano and GLM each matched 4 of 5 requests.** Nano returned five valid plans at the lowest mean cost per reply. Gemini responded fastest. This small comparison used five Paris requests per model on December 17, 2026.

| OpenRouter model | Valid plans | Full matches | Median latency | Mean cost per reply |
| --- | ---: | ---: | ---: | ---: |
| `z-ai/glm-5.3-flash` | 4/5 | 4/5 | 6.56 s | $0.000721 |
| `qwen/qwen3.8-flash` | 0/5 | 0/5 | 40.66 s | $0.002260 |
| `google/gemini-2.5-flash-lite` | 3/5 | 3/5 | 1.79 s | $0.000383 |
| `openai/gpt-4.1-nano` | 5/5 | 4/5 | 2.12 s | $0.000312 |

Latency and cost cover returned replies, including invalid ones. Qwen timed out on four of five attempts, so its figures describe one reply. All other models returned five replies each.

A full match requires a valid schedule plus the requested stop counts, venue order and timing or named places. [Read the scoring rules and failure cases](docs/model-comparison.md) or [inspect all 20 attempts](benchmarks/2026-12-17.json).

## Engineering highlights

### How a request becomes a trip

```mermaid
flowchart TD
    UI[React and Leaflet] --> Gate[Vercel gateway and Turnstile]
    Gate --> API[Bun and Hono on Render]
    API --> Search[Rank nearby places]
    Search <-->|Venue data| Places[Photon, OpenFreeMap and cache]
    Search -->|Numbered shortlist| AI[OpenRouter]
    AI --> Check[Check IDs, hours and walking gaps]
    Check -->|Valid trip| DB[(Supabase Postgres)]
    Check -->|Eligible conflict, retry once| AI
    API -->|Usage and failures| Logs[PostHog]
```

### Inside a replan

A garden visit ends at 11:00 and the gallery is six minutes away. If the gallery is flexible, Trippy moves it to 11:06. If both bookings are fixed, the schedule fails. [Trace the request from a venue ID to a saved map pin](docs/planning-walkthrough.md).

### Technology choices

[Why this stack](docs/architecture.md#technology-choices) · [Place ranking and cache](docs/development.md#place-discovery-and-ranking) · [PostHog monitoring](docs/development.md#ai-monitoring)

### Database design

[Postgres ownership policies](docs/architecture.md#database-design) isolate trips. In a concurrency test, eight calls competed for the final $0.12 of the daily budget. Only one reached the simulated provider.

### Cloudflare and API security

[Turnstile and gateway checks](docs/architecture.md#cloudflare-and-api-security) protect guest signup and planning. Guest networks share 20 model calls per day. Google accounts get 50 each. The app also enforces a $10 daily ceiling across users.

## Evaluation results

The [offline suite](docs/evaluations.md) checks 29 metrics without credentials. In a separate outage test, the retriever found **6/6 landmarks** with Photon disabled and recovered the same six after restarting with venue network access blocked. [See the reference points and tolerances](docs/evaluations.md#two-outage-scenarios).

## Development workflow

[Local modes](docs/quickstart.md) · [API examples](docs/api.md) · [Deployment](docs/deployment.md) · [Troubleshooting](docs/troubleshooting.md)

Every push to the public repository runs [tests](.github/workflows/tests.yml) and [offline evaluations](.github/workflows/evals.yml). Paid benchmarks and live provider checks are manual.

**Trippy is a personal project.** Verify travel details with official sources before booking.
