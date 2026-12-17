# Trippy · AI trip planner

[Try the live planner](https://trippy-ai-trip-planner.vercel.app) · [API health](https://trippy-api-mdxp.onrender.com/health) · [Developer guide](docs/development.md)

Trippy turns a destination, dates and a few preferences into a walkable itinerary. Type or dictate a request, explore numbered stops on the map, then ask for a different afternoon while keeping a favorite attraction in place.

**TypeScript · Bun · Hono · React · Supabase · OpenRouter · PostHog**

![Planning a two-day visit to Rome in Trippy](docs/planner.jpg)

## How a trip gets built

A language model can suggest a convincing itinerary that sends you to the wrong museum or leaves no time to get there. Trippy separates choosing places from checking whether the day works.

```mermaid
flowchart LR
    UI[React on Vercel] --> API[Bun API on Render]
    API --> Search[Venue retrieval]
    Search --> Cache[Memory and Supabase]
    Search --> Sources[Photon and OpenFreeMap]
    Search --> Model[OpenRouter]
    Model --> Check[Validate IDs, hours and walks]
    Check --> Trips[Private trips in Supabase]
    Model --> Metrics[PostHog]
```

1. **Retrieve.** [Rank nearby venues](backend/place-retriever.ts) by interests, distance and variety. Combine OpenStreetMap identities with a compressed cache that survives restarts.
2. **Generate.** Send a shortlist with temporary IDs and [known opening windows](backend/hours.ts). The model chooses IDs and explains the fit. The [planner](backend/planner.ts) supplies the original coordinates and rejects invented IDs.
3. **Validate.** Reserve walking time, preserve fixed stops and check the full visit against known hours. A failed schedule gets one correction attempt before the app rejects it.
4. **Edit.** [Replace or reorder a stop](backend/visits.ts), compare a proposed day with the saved plan, or add the itinerary to Google Calendar. Supabase row-level security isolates trips by owner.

## Verification

| Check | Result | Reproduce |
| --- | --- | --- |
| Offline evaluations with frozen data and scripted model replies | 29/29 passed | `pnpm eval` |
| Landmark identity and coordinates in Rome, Paris and Tel Aviv | 6/6 passed with Photon disabled and again with providers blocked after restart | `pnpm eval:failover` |
| Production browser test on December 16, 2026 | Created a Rome trip, checked guest isolation, changed to Paris, previewed and saved a day on mobile, reopened and deleted the trip | [Production test instructions](docs/development.md#live-end-to-end-test) |

These are regression checks on specific cases. Hours may be missing and walking times can be estimates. Verify travel details and ticket availability with official sources.

## Observability and cost controls

[PostHog instrumentation](backend/monitor.ts) records model latency, token usage, candidate counts and error categories without sending trip prompts or replies. A successful model response can still fail schedule validation. Run `pnpm eval` followed by `pnpm dashboard` to inspect local checks and recent development calls.

A shared [daily spending ledger](supabase/migrations/002_cache_and_budget.sql) reserves funds before each live model request, including retries. Concurrent requests share a $10 UTC daily ceiling. The live demo uses a free backend instance that may take time to wake up.

## Run locally without keys

Install Bun and pnpm 10. Run these commands in the repository root.

```sh
pnpm install --frozen-lockfile
pnpm demo
```

In a second terminal, run `pnpm web` and open [localhost](http://127.0.0.1:5173). Demo trips use sample activities and in-memory storage. See the [developer guide](docs/development.md) for live AI, database setup, monitoring, deployment and tests.

Trippy is a personal project. Verify all details independently and use it at your own risk.
