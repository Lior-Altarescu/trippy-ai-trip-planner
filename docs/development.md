# Trippy development and operations

[Local quick start](quickstart.md) · [API examples](api.md) · [Deployment](deployment.md) · [Troubleshooting](troubleshooting.md) · [Evaluation report](evaluations.md)

[Architecture and security](architecture.md) · [Model benchmark](model-comparison.md) · [Planning walkthrough](planning-walkthrough.md)

## Before opening a pull request

Run `pnpm check`, `pnpm test`, `pnpm eval`, `pnpm check:docs` and `pnpm build`. Stage new files before checking relative links. [CI](../.github/workflows/tests.yml) also runs local database tests and Chromium checks. Live model calls stay opt-in.

## Web app

[Pick a local mode](quickstart.md#choose-a-mode). Vite proxies /api to the selected backend. [Troubleshoot connection errors](troubleshooting.md).

## AI monitoring

The PostHog Wizard is installed as a development dependency. Run `pnpm exec wizard --help` for commands or `pnpm exec wizard doctor` to diagnose setup. The wizard may require its own browser login. Trippy already instruments OpenRouter, so avoid enabling a second generation tracker.

Every live OpenRouter attempt emits a structured ai_generation log. To export events to PostHog, set POSTHOG_PROJECT_KEY to the project token and POSTHOG_HOST to https://us.i.posthog.com or https://eu.i.posthog.com in .env and restart the backend. Leave the token blank for local logging only.

In PostHog AI Observability, inspect traces for create_trip and update_trip. Group by model and prompt_version, compare failure rate, p95 latency and total cost per validated plan. Filter on $ai_is_error to review provider failures, invalid JSON, schedule conflicts and budget violations. A successful generation passed initial grounding. Walking and opening-hour checks and database writes happen afterward. Usage and cost are only present when reported by the provider.

The event excludes traveler identifiers, destinations, prompts and responses. Trippy also captures browser events and operational logs as described below. See [manual capture](https://posthog.com/docs/ai-observability/installation/manual-capture) and [pricing](https://posthog.com/pricing).

## Backend

The [Bun entry point](../backend/server.ts) selects the storage and model adapters for the [Hono routes](../backend/app.ts).

## Local Supabase

[Local quick start](quickstart.md#local-supabase)

## Try the API

[API examples](api.md#try-the-api)

## Hosted Supabase with sample itineraries

[Local quick start](quickstart.md#hosted-supabase-with-sample-itineraries)

## Connect live services

[Local quick start](quickstart.md#connect-live-services)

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

[API examples](api.md#destination-lookup)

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

**Google Calendar** adds the saved stops to the chosen Google account’s primary calendar after explicit consent. Enable the Google Calendar API in the Supabase Google OAuth client’s project. Authorization uses a same-tab PKCE redirect through Supabase. Connect and Export confirms the copy before redirecting. On approval the saved trip opens and exports automatically. Calendar events use destination-local time. The browser requests calendar.events.owned only on connection and keeps the access token in memory for that operation. Repeated imports skip identical event IDs. Changes and deletions do not sync automatically.

## Google sign-in

[Deployment checklist](deployment.md#google-sign-in)

## Quality dashboard and preview

Run `pnpm eval` and `pnpm dashboard`, then open http://127.0.0.1:4174. The loopback server displays the latest offline results and the latest development server's call sample, up to 100 calls. The local files contain check names, status, counts, latency, operation, model and timestamps. Set NODE_ENV=production to disable local call recording. Keep the dashboard and .trippy-*.json files private.

With Vite running, `pnpm test:editor` exercises the browser with an isolated Bun API, in-memory trips and unavailable place providers. `pnpm test:account` simulates the Google redirect, PKCE exchange and sign-out. Both use Playwright Chromium. For a private preview use a single Bun API instance with the Supabase cache. Before opening access, test real sign-in, sign-out, isolation and generation on the preview origin. Set provider spending limits and rate limits for guest signup and generation.

## Daily OpenRouter guard

[Deployment checklist](deployment.md#daily-openrouter-guard)

## Free preview deployment

[Deployment checklist](deployment.md#free-preview-deployment)

## Credential checks

[Deployment checklist](deployment.md#credential-checks)

## Browser and API monitoring

The production frontend requests the public PostHog ingestion token from /telemetry. Private API keys remain server-side. Masked replay starts by default when the PostHog project enables recording. Inputs and text are masked, map and link regions are blocked, and network bodies, headers and console recording are disabled. Do Not Track and Global Privacy Control disable browser monitoring. Browser IDs live in memory and rotate on reload, so counts represent anonymous browser visits rather than unique people.

- Web Analytics receives a pageview for each screen change. Product Analytics captures explicit itinerary actions, not arbitrary clicks or fields.
- Error Tracking receives sanitized browser exceptions, network failures and server errors. Filter request_failed events by operation and status. A missing status can indicate a network failure. No request ID is available if no response arrived.
- PostHog Logs receives route templates, method, status, duration and request ID under trippy-api. Successful autocomplete traffic, telemetry configuration, preflight and health checks are excluded. Browser monitoring requires the telemetry endpoint and PostHog to be reachable.
- The browser limits tracked actions to 120 and error reports to ten per page lifetime. Each backend process caps request logs at 60 per minute and server exceptions at two per minute. These controls reduce volume. The organization's Free billing plan is the billing safeguard.
- Run `pnpm test:monitoring` locally without VITE_API_ORIGIN. The browser test uses a fake ingestion endpoint and verifies sensitive sample values are excluded.

## Quotas and the production gateway

[Deployment checklist](deployment.md#quotas-and-the-production-gateway)

### Abuse controls on the free Render instance

[Process-local limits and emergency switch](deployment.md#abuse-controls-on-the-free-render-instance)

## Running the browser suite without model credentials

Start `bun e2e/fixture.ts` and `pnpm web --strictPort` in separate terminals. Run `TRIPPY_FIXTURE=1 pnpm test:e2e` to exercise create, isolation, edit, preview, save and delete with in-memory storage and deterministic places. The default live test still requires a live API and can spend model credits. Use `pnpm test:monitoring` for the production build with intercepted PostHog requests.

For database tests, use a disposable project on a trusted machine. If Docker publishes ports beyond loopback, the local startup script stops the stack with data retained. Only ephemeral GitHub-hosted runners may proceed with that binding.

See the [security policy](../SECURITY.md) for private reports and deployment controls.
