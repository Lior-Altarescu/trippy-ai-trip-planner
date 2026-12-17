# How Trippy works

[README](../README.md) · [Developer guide](development.md) · [Trace a single decision](planning-walkthrough.md)

## Technology choices

| Choice | Why it fits Trippy |
| --- | --- |
| TypeScript, React, Vite and Leaflet | The itinerary and map share typed stop data. Selecting a marker can focus the matching visit without a second place lookup. Vite provides a local API proxy and builds the frontend. |
| Bun, Hono and pnpm | Bun runs the TypeScript API and tests directly. Hono keeps authentication and limits in middleware that can be tested without a listening server. pnpm locks dependencies across the project. |
| OpenRouter and Zod | OpenRouter exposes model pricing controls and usage metadata. Zod supplies the response schema and runtime checks. Changing models requires revisiting the cost assumptions and rerunning evaluations. |
| OpenStreetMap, Photon and OpenFreeMap | Stable venue IDs connect search, map pins and saved trips. A second retrieval path helps during outages, though both sources depend on OpenStreetMap coverage. |
| Supabase Auth and PostgreSQL | Google and guest sessions share one ownership model. Row-level security isolates trips, while transactions prevent simultaneous AI requests from spending the same remaining budget. |
| Vercel, Render and Cloudflare Turnstile | Vercel serves the UI and checks challenges before forwarding requests. One free Render instance runs Bun and keeps short-lived state in memory. It can take time to wake up. |
| PostHog and Playwright | PostHog tracks latency, model usage and failures. Playwright checks what users actually see across browser sessions and screen sizes. |

## Database design

Why use Postgres for a trip planner? A trip fits naturally into one nested document, but ownership and spending need rules that hold across requests. Trippy puts the itinerary in JSONB and uses relational keys, row-level security and atomic updates for those rules.

```mermaid
erDiagram
    AUTH_USERS ||--o{ TRIPS : owns
    AUTH_USERS {
        uuid id PK
    }
    TRIPS {
        uuid id PK
        uuid user_id FK
        jsonb brief
        jsonb plan
        timestamp created_at
    }
    AI_SPEND ||--o{ AI_PENDING : reserves
    AI_SPEND {
        date day PK
        numeric usd
    }
    AI_PENDING {
        uuid id PK
        date day FK
    }
    AI_DAILY_CALLS {
        date day PK
        text subject PK
        int calls
    }
    PLACE_CACHE {
        text key PK
        bigint updated
        text payload
        int bytes
    }
```

The [ownership policy](../supabase/migrations/001_trips.sql) checks `auth.uid() = user_id` for reads and writes. The [trip store](../backend/storage.ts) uses the caller’s token. Only [server operations](../backend/operations.ts) use the privileged key for shared cache and accounting data.

<details>
<summary><strong>Concurrency test · What happens when eight calls compete for the last $0.12?</strong></summary>

The [database integration test](../backend/operations.test.ts) starts a local ledger at $9.88 against a $10 ceiling. Eight requests arrive together. PostgreSQL locks the spending row and checks the ceiling as part of the update. A single request reaches the simulated provider. Its $0.001 charge leaves the ledger at $9.881, too little room for another $0.12 reservation.

If the provider never reports a cost, the reservation stays in place. This protects the ceiling at the cost of potentially blocking requests early.

</details>

### What gets stored

| Data | Location and lifetime |
| --- | --- |
| Trip preferences and itineraries | [Postgres trips](../supabase/migrations/001_trips.sql) stores nested JSON alongside an indexed owner ID. Both guests and Google users save trips. Clearing guest browser storage can lose access without deleting the server copy. |
| Public venue results | A small memory cache handles repeated lookups. The [shared compressed cache](../backend/place-cache.ts) survives Render restarts and keeps public records separate from private plans. |
| AI usage and spend | [Daily counters](../supabase/migrations/003_ai_quotas.sql) and [spending reservations](../supabase/migrations/002_cache_and_budget.sql) live in Postgres, so restarting the API cannot reset the daily budget. |
| Pending edits and Calendar access | A day preview digest expires after 30 minutes or an API restart. The browser holds the Google Calendar access token in memory for the export. |

## Cloudflare and API security

```mermaid
sequenceDiagram
    participant B as Browser
    participant V as Vercel gateway
    participant C as Cloudflare Turnstile
    participant R as Render API
    participant S as Supabase
    B->>V: Guest signup or planning request with token
    V->>C: Verify token server-side
    C-->>V: Success, hostname and action
    alt Missing, invalid or mismatched challenge
        V-->>B: Reject before reaching Render
    else Valid challenge
        V->>R: Proxy secret and keyed IP digest
        R->>R: Apply network limits
        alt Guest signup
            R->>S: Create anonymous session
        else Planning
            R->>S: Validate session
            R->>R: Check generation slots and emergency switch
            R->>S: Reserve quota and budget before model dispatch
        end
    end
```

The [gateway](../api/gateway.ts) checks a different action for signup and planning, so a signup token cannot authorize a model request. The [gateway tests](../backend/gateway.test.ts) cover missing keys, mismatched actions and forged identity headers. Turnstile screens automated traffic. Supabase still decides which trips the caller can access.

### Operating limits

- **At the gateway** — Turnstile is required for guest signup and AI planning. Render checks a shared proxy secret on every route except health. Trip operations also require a valid user session.
- **At the model boundary** — Guests share 20 calls per network per UTC day. Google accounts get 50 each. Batches and retries count separately. The server reserves $0.12 before each dispatch against a shared **$10 daily ceiling** and reconciles reported cost afterward.
- **During spikes** — The API limits each IP to 60 requests per minute and five guest signups per hour. Each identity gets five model attempts per minute and one active generation, with five generations total. These short-term limits reset on restart. Operators can pause planning with `AI_DISABLED=true`.
- **In monitoring** — [Model telemetry](../backend/monitor.ts) records latency, candidate counts, token usage, cost and errors. It omits prompts and model replies. See the [privacy policy](https://trippy-ai-trip-planner.vercel.app/privacy.html) for browser analytics and masked replay.

[Gateway and quota setup](deployment.md#quotas-and-the-production-gateway)
