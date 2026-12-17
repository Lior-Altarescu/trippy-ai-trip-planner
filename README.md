[![Trippy — Your AI trip planner](docs/media/banner.svg)](https://trippy-ai-trip-planner.vercel.app/)

[![Tests](https://github.com/Lior-Altarescu/trippy-ai-trip-planner/actions/workflows/tests.yml/badge.svg?branch=main&event=push)](https://github.com/Lior-Altarescu/trippy-ai-trip-planner/actions/workflows/tests.yml?query=branch%3Amain)
[![AI evals](https://github.com/Lior-Altarescu/trippy-ai-trip-planner/actions/workflows/evals.yml/badge.svg?branch=main&event=push)](https://github.com/Lior-Altarescu/trippy-ai-trip-planner/actions/workflows/evals.yml?query=branch%3Amain)

**[Try Trippy ↗](https://trippy-ai-trip-planner.vercel.app/)** · [Architecture](#architecture) · [Model comparison](#openrouter-benchmark) · [Quick start](#run-locally-without-api-keys)

> “Keep the museum and coffee, then find a park by the Seine.”

Build a walking itinerary with AI. Pick a stop, ask for a change and preview the new route before saving.

[![A Paris trip from voice input to a revised walking route and Calendar export](docs/media/demo.gif)](https://trippy-ai-trip-planner.vercel.app/)

*14-second demo with simulated dictation, AI replies and Calendar access.* [Static view](docs/paris.jpg) · [Mobile view](docs/media/mobile-preview.webp)

## What you can do

| Plan and explore | Personalize and share |
| --- | --- |
| ![](docs/media/voice.svg) **Plan by voice**<br>Dictate a request or listen to the day. | ![](docs/media/pace.svg) **Choose your style**<br>Pick interests, meals and pace. |
| ![](docs/media/map.svg) **Explore the map**<br>Tap pins to highlight stops or open Google Maps. | ![](docs/media/walk.svg) **Walk between stops**<br>See distances and travel time built into the day. |
| ![](docs/media/ideas.svg) **Discover alternatives**<br>Browse nearby ideas by category. | ![](docs/media/chat.svg) **Ask Trippy**<br>Swap one stop, a day or the whole trip. |
| ![](docs/media/lock.svg) **Keep favorites**<br>Lock a visit while replanning around it. | ![](docs/media/calendar.svg) **Export to Calendar**<br>Copy stops in the destination’s time zone. |

Plan as a guest or sign in with Google to access saved trips across devices.

## Architecture

[![React and Leaflet on Vercel connect through Turnstile to a Bun API on Render, backed by OpenStreetMap data, OpenRouter and Supabase. PostHog tracks usage.](docs/media/architecture.svg)](docs/architecture.md)

[Database schema](docs/architecture.md#database-design) · [Security flow](docs/architecture.md#cloudflare-and-api-security) · [AI monitoring](docs/development.md#ai-monitoring)

## How the AI plans a day

![Rank mapped places, generate a shortlist-based plan, check hours and walking gaps, then save. Eligible conflicts get one retry.](docs/media/ai-pipeline.svg)

The model selects numbered places. Trippy restores their coordinates and checks known opening hours. If a visit ends at 11:00 and the next stop is six minutes away, a flexible booking can move to **11:06** without another model call.

[Follow a real test case →](docs/planning-walkthrough.md)

## OpenRouter benchmark

**Four models, five Paris requests each.** GPT-4.1 Nano and GLM tied on full matches. Nano cost less per reply. Gemini responded fastest.

[![Nano and GLM matched four requests each, Gemini three and Qwen none. See the report for costs and latency.](docs/media/benchmarks.svg)](docs/model-comparison.md)

A full match meets the schedule, stop order and timing requirements. [Scoring and failure cases](docs/model-comparison.md) · [All 20 attempts](benchmarks/2026-12-17.json)

## Reliability and security

- **On push** · GitHub Actions runs [31 tests](.github/workflows/tests.yml), Playwright and [29 offline evaluation metrics](docs/evaluations.md).
- **During an outage test** · [6/6 landmarks](docs/evaluations.md#two-outage-scenarios) recovered without Photon, then 6/6 from cache after a restart.
- **In production** · Cloudflare Turnstile screens guest signup and planning. Postgres isolates trips and enforces a $10 daily AI budget.

## Tech stack

[![React, Vite, Leaflet, TypeScript, Bun, Hono, OpenRouter, Zod, OpenStreetMap, Supabase, PostgreSQL, PostHog, Vercel, Render, Cloudflare, pnpm, GitHub Actions and Google Calendar](docs/media/tech-stack.svg)](docs/architecture.md#technology-choices)

[Why these tools?](docs/architecture.md#technology-choices) · [Browser tests](e2e/) · [Icon source](https://simpleicons.org/)

## Run locally without API keys

Install Bun, Node.js 24 and pnpm 10. Start the sample API from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm demo
```

Run `pnpm web` in a second terminal and open [localhost:5173](http://127.0.0.1:5173/).

[Setup](docs/quickstart.md) · [API](docs/api.md) · [Development](docs/development.md) · [Deployment](docs/deployment.md) · [Troubleshooting](docs/troubleshooting.md)

Trippy is a personal project. Verify travel details with official sources before booking.
