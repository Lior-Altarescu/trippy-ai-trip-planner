# Trippy · AI trip planner

[![Tests](https://github.com/Lior-Altarescu/trippy-ai-trip-planner/actions/workflows/tests.yml/badge.svg?branch=main&event=push)](https://github.com/Lior-Altarescu/trippy-ai-trip-planner/actions/workflows/tests.yml?query=branch%3Amain)
[![AI evals](https://github.com/Lior-Altarescu/trippy-ai-trip-planner/actions/workflows/evals.yml/badge.svg?branch=main&event=push)](https://github.com/Lior-Altarescu/trippy-ai-trip-planner/actions/workflows/evals.yml?query=branch%3Amain)

**[Plan a trip ↗](https://trippy-ai-trip-planner.vercel.app/)** · [Model results](#openrouter-benchmark) · [Architecture](docs/architecture.md) · [Run locally](#run-locally-without-api-keys)

> “Start at the Cluny Museum, stop for coffee, then find a quiet park.”

Trippy turns that request into a walkable day. Tap a map pin to find the stop, listen to the itinerary, or ask Trippy to change just the afternoon.

[![Paris itinerary with three numbered stops, walking directions and an interactive map](docs/paris.jpg)](https://trippy-ai-trip-planner.vercel.app/)

| Plan | Explore | Change your mind |
| --- | --- | --- |
| Type or dictate a request. Pick interests, meals and pace. | Compare nearby alternatives, see walking times and open Google Maps. | Lock favorites, swap stops or replan a day. Preview before saving. |

Use guest mode, save trips across devices with Google sign-in, or export to Google Calendar.

## How Trippy plans a day

The model picks places. Trippy verifies their IDs, restores map coordinates and checks known opening hours.

[![Six steps from a spoken or typed request through Turnstile, venue retrieval, model selection and validation to a private trip in Supabase](docs/planning-route.svg)](docs/architecture.md)

**Six minutes short?** Trippy moves a flexible visit without another AI call. Two fixed bookings mean the schedule fails.

[![A six-minute walk fits by moving the first visit to 09:54 or the second to 11:06](docs/walking-time.svg)](docs/planning-walkthrough.md)

[Trace the decision in code](docs/planning-walkthrough.md) · [See the database schema](docs/architecture.md#database-design) · [Follow the security checks](docs/architecture.md#cloudflare-and-api-security)

## OpenRouter benchmark

**20 live requests · 4 models · 1 Paris shortlist.** GPT-4.1 Nano and GLM matched 4 of 5 requests each. Nano cost less per reply. Gemini was fastest at 1.79 seconds median.

<details>
<summary>Compare quality, latency and cost</summary>

| OpenRouter model | Valid plans | Full matches | Median latency | Mean cost per reply |
| --- | ---: | ---: | ---: | ---: |
| `z-ai/glm-5.3-flash` | 4/5 | 4/5 | 6.56 s | $0.000721 |
| `qwen/qwen3.8-flash` | 0/5 | 0/5 | 40.66 s | $0.002260 |
| `google/gemini-2.5-flash-lite` | 3/5 | 3/5 | 1.79 s | $0.000383 |
| `openai/gpt-4.1-nano` | 5/5 | 4/5 | 2.12 s | $0.000312 |

Latency and cost cover returned replies, including invalid ones. Qwen timed out on four of five attempts, so its figures describe one reply. All other models returned five replies each.

A full match requires a valid schedule, the requested stops in order, and the specified time or place constraints. [Scoring and failure examples](docs/model-comparison.md) · [Raw results](benchmarks/2026-12-17.json)

</details>

## Under the hood

- **React, Vite and Leaflet** keep the timeline and map in sync. **TypeScript, Bun and Hono** run the planner.
- **Postgres** enforces a $10 daily AI budget. **PostHog** tracks latency, tokens and cost across **Vercel and Render**.
- **GitHub Actions** runs Playwright and [29 offline metrics](docs/evaluations.md) on push. A separate outage test recovered [6/6 landmarks](docs/evaluations.md#two-outage-scenarios) with Photon disabled.

## Run locally without API keys

```sh
pnpm install --frozen-lockfile
pnpm demo  # Sample API
pnpm web   # In a second terminal
```

Open [localhost:5173](http://127.0.0.1:5173/).

[Setup](docs/quickstart.md) · [API](docs/api.md) · [Development](docs/development.md) · [Deployment](docs/deployment.md) · [Troubleshooting](docs/troubleshooting.md)

Trippy is a personal project. Verify travel details with official sources before booking.
