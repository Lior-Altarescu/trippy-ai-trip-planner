# Trippy development and operations

[Choose a development mode](../README.md#development-workflow) · [Database design](../README.md#database-design) · [Security flow](../README.md#cloudflare-and-api-security) · [Evaluation report](evaluations.md) · [Documentation roadmap](documentation-plan.md)

## Web app

Install dependencies with `pnpm install --frozen-lockfile`. Run `PORT=3004 pnpm start` and, in a second terminal, `API_PORT=3004 pnpm web`. Visit http://127.0.0.1:5173. For offline development run `pnpm demo` and `pnpm web` instead. Use separate browser profiles when switching between demo and hosted sessions. The production build is `pnpm build`. For same-origin hosting, proxy /api/ to the backend and strip the /api prefix. For separate hosts follow the preview instructions below.

## AI monitoring

The PostHog Wizard is installed as a development dependency. Run `pnpm exec wizard --help` for commands or `pnpm exec wizard doctor` to diagnose setup. The wizard may require its own browser login. Trippy already instruments OpenRouter, so avoid enabling a second generation tracker.

Every live OpenRouter attempt emits a structured ai_generation log. To export events to PostHog, set POSTHOG_PROJECT_KEY to the project token and POSTHOG_HOST to https://us.i.posthog.com or https://eu.i.posthog.com in .env and restart the backend. Leave the token blank for local logging only.

In PostHog AI Observability, inspect traces for create_trip and update_trip. Group by model and prompt_version, compare failure rate, p95 latency and total cost per validated plan. Filter on $ai_is_error to review provider failures, invalid JSON, schedule conflicts and budget violations. A successful generation means validation passed. Database writes are outside this measurement. Usage and cost are only present when reported by the provider.

The event excludes traveler identifiers, destinations, prompts and responses. Trippy also captures browser events and operational logs as described below. See [manual capture](https://posthog.com/docs/ai-observability/installation/manual-capture) and [pricing](https://posthog.com/pricing).

## Backend

TypeScript API using Bun and Hono. Install Bun and pnpm 10, then run `pnpm install --frozen-lockfile` and `pnpm demo`. Demo mode binds to localhost, uses sample activities and loses all sessions and trips on restart.

## Local Supabase

With Docker running, run `pnpm db:start` once to start PostgreSQL, Auth and the REST API. The CLI applies migrations on the first start. Keep CLI output private as it can include local keys. The start script requests a loopback-only Docker network. Docker Desktop can override the binding. Check the reported addresses and stop the stack with `pnpm db:stop` when finished. The live app does not require local Docker.

Run `pnpm test:db` to exercise two real local anonymous users and check isolation. Each run creates two local Auth accounts and removes the test trip. Run `pnpm local` to serve the API on port 3002 with persistent local Supabase storage and sample itineraries. No OpenRouter key is required. Use port 3002 in the example below. Keep the same session to retrieve your trips.

Stop the API with Ctrl+C and use `pnpm db:stop` to stop the stack while retaining local data. These commands do not configure a hosted project.

## Try the API

Run in another terminal with Bun installed.

```sh
base=http://127.0.0.1:3001
curl -fsS "$base/health"
token=$(curl -fsS -X POST "$base/auth/anonymous" | bun -e 'console.log((await Bun.stdin.json()).access_token)')
auth="Authorization: Bearer $token"
curl -fsS "$base/trips" -H "$auth" -H 'Content-Type: application/json' -d '{
  "destination":"Rome", "start":"2027-09-10", "end":"2027-09-12",
  "currency":"EUR",
  "preferences":"History and relaxed afternoons"
}'
curl -fsS "$base/trips" -H "$auth"
```

Use the same bearer token for all trip requests. GET /trips returns up to 50 recent trips. GET /trips/:id reads one. PUT /trips/:id takes a full replacement brief and regenerates the itinerary. Failed generations leave the previous trip untouched. DELETE /trips/:id removes it.

Dates are inclusive with no fixed duration limit. End dates must be on or after start dates. Live plans use one model request per five-day batch, plus possible retries. Later batches exclude previously scheduled venues. The full itinerary is validated before saving. Large ranges take longer, cost more and can exhaust available venues. Travelers and budget are optional. Estimates default to USD per person. API clients may provide travelers, budgetCents and currency (USD, EUR, GBP or ILS). Transport and lodging are excluded. Places, hours and prices are unverified.

## Hosted Supabase with sample itineraries

Run `pnpm hosted` with SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in .env. Use port 3003 in the example. This mode creates real hosted users and trips with sample activities. The current hosted database already has migration 001 and anonymous sign-in enabled.

## Connect live services

1. For a new project only, enable Supabase anonymous sign-ins. Apply [001 trips](../supabase/migrations/001_trips.sql), [002 cache and budget](../supabase/migrations/002_cache_and_budget.sql) and [003 AI quotas](../supabase/migrations/003_ai_quotas.sql) in order.
2. If .env is missing, copy .env.example to .env and supply the Supabase URL, publishable key, OpenRouter key and OPENROUTER_MODEL=z-ai/glm-5.3-flash. Use the publishable key for user sessions. The backend also requires SUPABASE_SECRET_KEY for the service-only cache and daily ledger.
3. Stop the demo and run `pnpm start` or `pnpm dev`. Repeat the example. Each generation can incur charges. Live sessions return a refresh token. Use Supabase Auth to refresh expired access tokens.
4. Keep the server local until signup protection, request quotas and a spending cap are configured. Never commit .env or share tokens.

Run `pnpm check` and `pnpm test` for type checking and offline tests. Live Google sign-in requires enabling the provider in Supabase.

## Live end-to-end test

Start the live backend and web app as above. Install Chromium with `pnpm exec playwright install chromium` or set `CHROMIUM_PATH` to an existing Chromium executable. Run `pnpm test:e2e` against port 5173.

The local Vite proxy bypasses the production challenge. For a deployment you administer, use the public frontend origin below. A headless browser can stall at Turnstile. Verify that flow interactively and keep production challenges enabled.

```sh
TRIPPY_SITE_URL=https://your-site.vercel.app \
TRIPPY_API_URL=https://your-site.vercel.app/api pnpm test:e2e
```

This test normally makes four billable OpenRouter calls. Invalid schedules, repeated stops or meal errors can trigger one additional attempt per generation. It uses two isolated guest sessions, checks saving and reopening, access control, editing, mobile replanning and deletion. It checks the AI's requested start time, so results can vary between runs. It attempts to delete the test trip on failure. The two anonymous Supabase accounts remain until an administrator removes the temporary guest IDs printed at the end.

## Conversational planning

Choose a destination and dates. Type or dictate preferences into one notes field. Interests, meals and daily pace are optional, and only one panel opens at a time. OpenRouter uses those preferences to generate the timeline and categorized alternatives. Recommendations only join a day after a replanning preview is saved.

The microphone accepts English dictation in compatible browsers. Dictation is also available for notes and day revisions. The browser may use a remote speech provider. Trippy only receives the resulting text when submitted. Run `node e2e/voice.mjs` with the frontend running to test with simulated speech.

## Destination lookup

GET /cities?q=Tel%20aviv returns up to six cities ranked by population. Use the selected name as destination and its numeric GeoNames ID as cityId. The server checks both and supplies the country and coordinates to the planner. For older API clients sending only an exact city name, the most populous match wins. The browser requires a selection.

City data comes from [GeoNames](https://www.geonames.org/) via [all-the-cities](https://www.npmjs.com/package/all-the-cities), normalized and ranked locally. The directory is a snapshot, so some small places, spelling variants and recent renames may be missing. Run `node e2e/cities.mjs` to test autocomplete.

## Place discovery and ranking

Live generation and day previews use [the place retriever](../backend/place-retriever.ts). It sends city coordinates and category filters to Photon for [OpenStreetMap data](https://www.openstreetmap.org/copyright) within 12 km of the city center. It filters unsupported types, malformed records, country mismatches and duplicate names or IDs. If Photon fails or has too few candidates, [OpenFreeMap](https://openfreemap.org/) supplies nearby [OpenMapTiles](https://openmaptiles.org/) points of interest with OSM IDs. Beach names are resolved from their OSM ways. The fallback samples the central neighborhood within 5 km. Its tiles lack country codes, so border cities may include nearby venues across a border. A day revision excludes places scheduled on other days.

The shortlist starts near the city center and favors explicit place and interest matches, nearby venues and category variety. It reserves space for selected meals. The limit is 20 plus seven candidates per day. The model receives temporary numeric IDs. The server validates selections, restores the original names, categories, OSM IDs and coordinates, and orders interchangeable stops by straight-line distance. Recommendations are sorted within categories by estimated detour for the selected day.

If coverage is insufficient, the API returns HTTP 424 and leaves the saved trip unchanged. Older trips still support name lookup. A mapped record does not guarantee current hours, accessibility, pricing or availability. No live events, review scores or ratings are used. PostHog generation events include candidate_count and retrieval_ms, without the venue list.

### Walking between stops

New itineraries and day previews request walking directions after stop ordering. Each destination stores the incoming distance and rounded-up walking minutes in `walkFromPrevious`. The scheduler fits flexible visits around fixed times, preserves visit durations and rejects impossible days. A retry can select closer venues. Existing itineraries keep their saved times until replanned.

When routing is unavailable, the scheduler estimates distance at 1.35 times the straight-line distance and assumes 4.5 km/h. The timeline marks these estimates with ≈. They cannot account for every barrier or pedestrian restriction.

### Persistent venue cache

The live backend uses an 8 MB compressed memory cache and a shared Supabase cache. Each query key stores public venue data only. Identical requests in flight share a single promise. Entries stay fresh for 24 hours and can serve as a fallback for up to 30 days if refresh fails or returns no venues. Writes prune old rows and limit compressed base64 payloads to 100 MB and 512 entries. Actual database space includes indexes and PostgreSQL overhead. SQLite is an explicit local override for testing. Leave PLACE_CACHE_PATH unset in production.

Run `pnpm cache:import` to import trippy-places.sqlite after migration 002. The importer preserves timestamps, checks each stored result and leaves the original file intact. Run `pnpm eval:cache` after warming the fallback for the three fixture cities to check Supabase persistence in a fresh process with venue providers blocked. Cache counters in live eval output and PostHog are cumulative per process. Compare memory and persistent hits with provider loads, stale responses and errors. No personalized AI output is shared across users.

## Checking attraction accuracy and the trip flow

Run `pnpm eval` for deterministic checks without API keys, network access or database writes. The suite combines frozen OpenStreetMap records from Rome, Paris and Tel Aviv with deliberately wrong and synthetic records. It checks attraction identity, category, coordinate precision, ranking, unknown IDs, duplicate selections, saved map pins, guest isolation, preview integrity and deletion. Any failed metric exits nonzero. These checks exercise a scripted model response and in-memory storage.

Run `pnpm eval:live` separately to check six named landmarks through the configured provider chain and cache. Run `pnpm eval:failover` to start with a fresh disposable SQLite file, force Photon requests to fail, and repeat in a second process with all network fetches blocked. The command compares OSM identifiers, names, categories and location tolerances. It does not call OpenRouter or create accounts. A missing or changed landmark needs investigation. A provider outage blocks the check and exits with code 2. Neither suite verifies opening hours or current availability.

Run `pnpm test:e2e` for real model, browser and storage integration. The planner keeps optional selections under Interests, Meals and Travel style. The planner and itinerary do not display prices.

The latest preview for an owned trip and day can be saved for 30 minutes. The server compares a digest of the saved trip and returned activities. A changed trip, server restart or evicted preview requires a new preview. This process-local mechanism assumes one API instance.

## Editing a saved itinerary

Choose **Ask Trippy → Edit stops**. Select one or more stops and preview replacements in the itinerary. More actions provides direct edits. Keep fixes the venue and start time through day replanning. Unlock kept visits before regenerating the full trip. Move swaps adjacent flexible visits. Remove keeps at least one activity and preserves requested meals. Replace offers up to three options based on nearby stops, category and preferences. The API checks the selected OSM identity again and recalculates walking time before saving. Older trips without mapped venues may need replanning first.

For published hours, the API requests OSM object IDs in batches and checks the full visit against opening_hours tags. A known conflict gets one generation retry. Missing data, holidays that require local rules and provider outages are shown as unverified. Ticket inventory and live reservations require confirmation with the venue.

**Google Calendar** adds the saved stops to the chosen Google account’s primary calendar after explicit consent. Enable the Google Calendar API in the Supabase Google OAuth client’s project. Authorization uses a same-tab PKCE redirect through Supabase. Connect and Export confirms the copy before redirecting. On approval the saved trip opens and exports automatically. See [Google verification](google-verification.md) for review steps. Calendar events use destination-local time. The browser requests calendar.events.owned only on connection and keeps the access token in memory for that operation. Repeated imports skip identical event IDs. Changes and deletions do not sync automatically.

## Google sign-in

Use the [Supabase Google setup guide](https://supabase.com/docs/guides/auth/social-login/auth-google). Configure the Google OAuth web client with the Supabase callback URL, save the client ID and secret in Supabase Auth and enable Google. Add the exact app origins with a trailing slash to the Supabase redirect allowlist, including http://127.0.0.1:5173/ for development. The browser uses PKCE and the publishable key. Keep client secrets out of the frontend. Guest trips remain separate and return on sign-out in the original browser.

## Quality dashboard and preview

Run `pnpm eval` and `pnpm dashboard`, then open http://127.0.0.1:4174. The loopback server displays the latest offline results and the latest development server's call sample, up to 100 calls. The local files contain check names, status, counts, latency, operation, model and timestamps. Set NODE_ENV=production to disable local call recording. Keep the dashboard and .trippy-*.json files private.

With Vite running, `pnpm test:editor` exercises the browser with an isolated Bun API, in-memory trips and unavailable place providers. `pnpm test:account` simulates the Google redirect, PKCE exchange and sign-out. Both use Playwright Chromium. For a private preview use a single Bun API instance with the Supabase cache. Before opening access, test real sign-in, sign-out, isolation and generation on the preview origin. Set provider spending limits and rate limits for guest signup and generation.


## Daily OpenRouter guard

Every live completion, including retries and five-day batches, reserves $0.12 in Supabase before dispatch, with a shared $10 ceiling per UTC day. The reservation covers the current GLM Flash model context at the configured maximum provider prices. Successful usage reports release the difference. Missing usage, timeouts and failed settlements conservatively retain the reservation. A database outage blocks dispatch. If changing models, review the context window, token prices, output limit and database reservation together.

This guard covers requests made by Trippy through this Supabase project. For protection outside the app, use a dedicated [OpenRouter key](https://openrouter.ai/settings/keys) with a $10 daily reset. Other keys, purchases and third-party use are separate.

## Free preview deployment

1. Push the project to a Git repository, excluding .env, SQLite files and local reports. Use the repository root for both hosts. The hosted database needs migrations 001 through 003. Generate a random proxy secret and configure the same TRIPPY_PROXY_SECRET on both hosts.
2. Import render.yaml as a Render Blueprint. Supply the Supabase URL, publishable key, server secret and OpenRouter key using Render's environment settings. Set FRONTEND_ORIGIN to the exact Vercel production origin, for example https://your-project.vercel.app. If the URL is pending, start with https://example.invalid and update it before testing. Leave PLACE_CACHE_PATH unset. Add POSTHOG_PROJECT_KEY and POSTHOG_HOST on Render to enable monitoring. Check /health after deployment.
3. Configure [Turnstile on the frontend hostname](#quotas-and-the-production-gateway). On Vercel set VITE_API_ORIGIN to the Render HTTPS origin without /api. Deploy using vercel.json. Add the Vercel origin with trailing slash to Supabase Auth redirects. Use a stable origin for previews. Rebuild if the API URL changes.
4. Test a cold start, sign-in, private trip isolation, an edit and a replan before inviting testers. The Render free instance can sleep and unsaved previews are process-local. Use a single instance. CORS is not an abuse control. Check the [active limits](#abuse-controls-on-the-free-render-instance) and review provider quotas. The local quality dashboard is excluded from the web build.

## Credential checks

Run `pnpm check:secrets` before sharing project files. The production web build and Render build run this check automatically. It scans source and built assets for common credential patterns and known configured values without printing matches. It skips local environment files, dependencies, SQLite and tool state. It cannot inspect Git history, remote logs or external dashboards. Keep the server-only .env outside Git and never put credentials in VITE_ variables. Keep TRIPPY_PROXY_SECRET and TURNSTILE_SECRET_KEY server-side.

## Browser and API monitoring

The production frontend requests the public PostHog ingestion token from /telemetry. Private API keys remain server-side. Masked replay starts by default when the PostHog project enables recording. Inputs and text are masked, map and link regions are blocked, and network bodies, headers and console recording are disabled. Do Not Track and Global Privacy Control disable browser monitoring. Browser IDs live in memory and rotate on reload, so counts represent anonymous browser visits rather than unique people.

- Web Analytics receives a pageview for each screen change. Product Analytics captures explicit itinerary actions, not arbitrary clicks or fields.
- Error Tracking receives sanitized browser exceptions, network failures and server errors. Filter request_failed events by operation and status. A missing status can indicate a network failure. No request ID is available if no response arrived.
- PostHog Logs receives route templates, method, status, duration and request ID under trippy-api. Successful autocomplete traffic, telemetry configuration, preflight and health checks are excluded. Browser monitoring requires the telemetry endpoint and PostHog to be reachable.
- The browser limits tracked actions to 120 and error reports to ten per page lifetime. Each backend process caps request logs at 60 per minute and server exceptions at two per minute. These controls reduce volume. The organization's Free billing plan is the billing safeguard.
- Run `pnpm test:monitoring` locally without VITE_API_ORIGIN. The browser test uses a fake ingestion endpoint and verifies sensitive sample values are excluded.


## Quotas and the production gateway

Apply 003_ai_quotas.sql after 002. Run supabase/tests/ai_quotas.sql in an isolated test transaction. Each outbound OpenRouter attempt (including corrections, five-day batches and replans) reserves one call and part of the global $10 budget. Failures after admission still count. Daily limits reset at midnight UTC. Google accounts get 50 calls per user ID. All other sessions share 20 per public IP, so a shared network can hit the cap together. Only a keyed digest of that IP is stored in the quota table. Old counters are pruned on the next admission.

Set the same randomly generated TRIPPY_PROXY_SECRET (at least 32 random bytes) on Render and Vercel. Deploy Vercel first. The browser calls /api on its own origin. Only /health is public directly on Render. Vercel forwards selected headers and supplies the trusted guest identifier. Opening the Vercel API directly still requires a valid session for trips.

For Turnstile, create a Managed widget for the production frontend hostname. Add VITE_TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY together in Vercel production and redeploy. Missing either key blocks guest signup and AI planning. The gateway checks the token and hostname, with separate signup and plan actions. Session renewal and manual edits do not require a new challenge. The local Vite proxy is development-only.

### Abuse controls on the free Render instance

Live requests through the gateway share 60 requests per minute and five anonymous signup attempts per hour per hashed IP. Health checks are exempt. The limits apply to Trippy's API. Supabase Auth has its own limits for direct requests. AI generation allows one active request per Google account or guest network, five overall and five model attempts per minute per identity, including retries. Short windows use bounded process memory and reset on restart. Daily quotas and spending reservations persist in Supabase.

Set AI_DISABLED=true in Render and redeploy to pause planning while keeping saved trips accessible. Remove it or set it to false to resume. PostHog receives api_rate_limited at most once every five minutes per process for backend HTTP 429 responses. Check the production OpenRouter key's independent spending limit in the provider dashboard. Avoid raising an existing lower cap.
