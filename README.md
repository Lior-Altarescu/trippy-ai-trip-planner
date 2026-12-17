# Trippy · AI trip planner

[![Tests](https://github.com/Lior-Altarescu/trippy-ai-trip-planner/actions/workflows/tests.yml/badge.svg?branch=main&event=push)](https://github.com/Lior-Altarescu/trippy-ai-trip-planner/actions/workflows/tests.yml?query=branch%3Amain)
[![AI evals](https://github.com/Lior-Altarescu/trippy-ai-trip-planner/actions/workflows/evals.yml/badge.svg?branch=main&event=push)](https://github.com/Lior-Altarescu/trippy-ai-trip-planner/actions/workflows/evals.yml?query=branch%3Amain)

[Try Trippy](https://trippy-ai-trip-planner.vercel.app/) · [Run locally](#run-locally-without-api-keys) · [Evaluation results](#evaluation-results) · [Developer guide](docs/development.md)

Trippy turns a destination, dates and a typed or spoken request into a day-by-day walking itinerary. Pick a stop on the map, keep a favorite, or ask Trippy to change one afternoon. Preview the changes before saving or export the trip to Google Calendar.

> **Try it in Prague** — “Keep the morning museum visit. Find a café and something indoors after 2 pm, all within walking distance.”

The engineering challenge is deciding which parts of that request to trust a language model with. Trippy lets the model choose from a shortlist of mapped places. The server owns their identities, coordinates, walking times and schedule checks.

![Trippy showing a two-day Rome itinerary with numbered stops on the map](docs/planner.jpg)

## Engineering highlights

| [AI evaluations](#evaluation-results) | [PostgreSQL](#database-design) | [Cloudflare Turnstile](#cloudflare-and-api-security) | [Development](#development-workflow) |
| --- | --- | --- | --- |
| 29 offline metrics passed. Six landmarks recovered through two outage scenarios. | Eight concurrent requests competed for one remaining model reservation. Only one passed. | The gateway checks the hostname and distinguishes guest signup from trip planning. | Four local modes separate UI work, database integration and live AI testing. |

## Inside a replan

A garden visit ends at 11:00. The model schedules a gallery for 11:00, but the route takes six minutes. Trippy moves the gallery to **11:06** if it is flexible. With two fixed bookings, it rejects the schedule.

![Trippy can move either flexible stop to fit a six-minute walk between two one-hour visits.](docs/walking-time.svg)

[Follow the Tel Aviv example from ranked places to a saved map pin →](docs/planning-walkthrough.md) · [See the scripted test](backend/eval.ts)

## How a request becomes a trip

```mermaid
flowchart TD
    UI[React app] --> Gateway[Vercel gateway]
    Gateway -->|Verified requests| API[Bun and Hono on Render]
    API --> Search[Retrieve and rank places]
    Search <-->|Public venue records| Cache[(Memory and Supabase cache)]
    Search -->|Cache miss| Sources[Photon and OpenFreeMap]
    Sources --> Search
    Search -->|Shortlist with temporary IDs| Model[OpenRouter]
    Model -->|Selected IDs and times| Checks[Validate visits and walking gaps]
    Checks -->|One correction for eligible failures| Model
    Checks -->|Valid itinerary| API
    API <-->|User session| DB[(Supabase trips and Auth)]
    API -->|Reserve before each model call| Ledger[(Supabase quotas and spending)]
    API -->|Usage and errors| Metrics[PostHog]
    UI -->|Optional export after consent| Calendar[Google Calendar]
```

1. **Find eligible places.** [City lookup](backend/cities.ts) resolves the destination. The [retriever](backend/place-retriever.ts) looks up OpenStreetMap venues through Photon and supplements sparse or unavailable results with OpenFreeMap tiles. It filters duplicates and ranks candidates by interests, proximity and variety.
2. **Give the model a bounded choice.** The [planner](backend/planner.ts) sends numbered candidates, preferences and known opening windows to GLM Flash through OpenRouter. It requests structured output in batches of up to five days. The server rejects unknown or repeated IDs and restores the original names and coordinates.
3. **Check the day.** Trippy orders flexible stops, [requests walking routes](backend/places.ts) and checks that each visit fits within [known hours](backend/hours.ts). If a museum ends at 13:00 and the next walk takes 18 minutes, a 13:10 arrival is invalid. A flexible visit can move. Certain conflicts trigger one model correction, and a failed replan leaves the saved trip intact.
4. **Let the traveler decide.** [Ask Trippy](frontend/main.tsx) previews a revised day. The [API](backend/app.ts) checks the submitted activities against the preview and the original trip before saving. [Calendar export](frontend/google-calendar.tsx) copies stops once in destination-local time. Later edits do not sync.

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

The [ownership policy](supabase/migrations/001_trips.sql) checks `auth.uid() = user_id` for reads and writes. The [trip store](backend/storage.ts) uses the caller’s token. Only [server operations](backend/operations.ts) use the privileged key for shared cache and accounting data.

<details>
<summary><strong>Concurrency test · What happens when eight calls compete for the last $0.12?</strong></summary>

The [database integration test](backend/operations.test.ts) starts a local ledger at $9.88 against a $10 ceiling. Eight requests arrive together. PostgreSQL locks the spending row and checks the ceiling as part of the update. A single request reaches the simulated provider. Its $0.001 charge leaves the ledger at $9.881, too little room for another $0.12 reservation.

If the provider never reports a cost, the reservation stays in place. This protects the ceiling at the cost of potentially blocking requests early.

</details>

### What gets stored

| Data | Location and lifetime |
| --- | --- |
| Trip preferences and itineraries | [Postgres trips](supabase/migrations/001_trips.sql) stores nested JSON alongside an indexed owner ID. Both guests and Google users save trips. Clearing guest browser storage can lose access without deleting the server copy. |
| Public venue results | A small memory cache handles repeated lookups. The [shared compressed cache](backend/place-cache.ts) survives Render restarts and keeps public records separate from private plans. |
| AI usage and spend | [Daily counters](supabase/migrations/003_ai_quotas.sql) and [spending reservations](supabase/migrations/002_cache_and_budget.sql) live in Postgres, so restarting the API cannot reset the daily budget. |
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

The [gateway](api/gateway.ts) checks a different action for signup and planning, so a signup token cannot authorize a model request. The [gateway tests](backend/gateway.test.ts) cover missing keys, mismatched actions and forged identity headers. Turnstile screens automated traffic. Supabase still decides which trips the caller can access.

### Operating limits

- **At the gateway** — Turnstile is required for guest signup and AI planning. Render checks a shared proxy secret on every route except health. Trip operations also require a valid user session.
- **At the model boundary** — Guests share 20 calls per network per UTC day. Google accounts get 50 each. Batches and retries count separately. The server reserves $0.12 before each dispatch against a shared **$10 daily ceiling** and reconciles reported cost afterward.
- **During spikes** — The API limits each IP to 60 requests per minute and five guest signups per hour. Each identity gets five model attempts per minute and one active generation, with five generations total. These short-term limits reset on restart. Operators can pause planning with `AI_DISABLED=true`.
- **In monitoring** — [Model telemetry](backend/monitor.ts) records latency, candidate counts, token usage, cost and errors. It omits prompts and model replies. See the [privacy policy](https://trippy-ai-trip-planner.vercel.app/privacy.html) for browser analytics and masked replay.

[Gateway and quota setup](docs/development.md#quotas-and-the-production-gateway)

## Evaluation results

**What happens if the main place provider goes offline?** With Photon blocked and an empty cache, Trippy found all six reference venues using OpenFreeMap. After a process restart, it recovered the same six from disk with venue network access blocked. The Colosseum matched its expected OpenStreetMap ID and landed 16 m from the reference point in both runs.

[See all six map references, tolerances and 29 offline metrics →](docs/evaluations.md)

| Check | Observed result | Reproduce |
| --- | --- | --- |
| [Offline evaluation](backend/eval.ts) with frozen places and scripted model responses | 29/29 metrics passed, including invented IDs, impossible walks, private edits and Calendar payloads | `pnpm eval` |
| [Provider failover](backend/eval-live.ts) in Rome, Paris and Tel Aviv | 6/6 landmarks with Photon disabled, then 6/6 from a restarted cache with network fetches blocked | `pnpm eval:failover` |
| API, gateway and local database tests | 31 tests passed, including concurrent spending reservations and request limits | `pnpm db:start`, `pnpm test:db`, `pnpm db:stop` |
| [Live browser workflow](e2e/live.mjs) | Created a Rome trip, verified guest isolation, changed to Paris, previewed and saved a day on mobile, reopened and deleted the trip | [Live setup](docs/development.md#live-end-to-end-test) and `pnpm test:e2e` |

These results cover specific test cases. The offline suite measures application behavior with controlled inputs. It cannot measure how often a live model recommends a good trip. The live browser test uses real services and can incur AI charges.

## Development workflow

Every push runs [tests](.github/workflows/tests.yml) and [offline AI evaluations](.github/workflows/evals.yml) on standard GitHub-hosted Linux runners while this repository is public. The badges show the latest push results on `main`. Open an AI evals run for the per-metric report. Tests use a disposable local Supabase stack and simulated Google integrations. Live provider checks and billable OpenRouter tests remain manual.

| Goal | API command | Web command | What runs |
| --- | --- | --- | --- |
| Iterate on the UI | `pnpm demo` | `pnpm web` | In-memory trips and sample activities |
| Test database policies | `pnpm local` | `API_PORT=3002 pnpm web` | Local Supabase after `pnpm db:start`, sample activities |
| Check hosted persistence | `pnpm hosted` | `API_PORT=3003 pnpm web` | Hosted Supabase with sample activities and real accounts |
| Exercise live AI | `pnpm start` | `pnpm web` | Hosted Supabase, venue providers and billable OpenRouter calls |

For a change to the planner, run `pnpm check`, `pnpm test` and `pnpm eval`. Run `pnpm dashboard` to [inspect offline results and recent local AI calls](docs/development.md#quality-dashboard-and-preview). Use [Playwright](e2e/) to check browser behavior and `pnpm build` to compile the frontend and scan for secrets.

[Local database setup](docs/development.md#local-supabase) · [Deployment guide](docs/development.md#free-preview-deployment) · [Render configuration](render.yaml) · [Vercel configuration](vercel.json)

## Run locally without API keys

Install [Bun](https://bun.sh/) and [pnpm 10](https://pnpm.io/installation). From the repository root, start the sample API in one terminal.

```sh
pnpm install --frozen-lockfile
pnpm demo
```

In a second terminal, run `pnpm web` and open [localhost:5173](http://127.0.0.1:5173). Demo mode uses sample activities and forgets trips on restart. Run `pnpm eval` without credentials or follow the [live setup guide](docs/development.md#connect-live-services) to use Supabase and OpenRouter.

**Trippy is a personal project.** Opening hours can be missing and walking times may be estimates, so verify details with official sources before traveling.
