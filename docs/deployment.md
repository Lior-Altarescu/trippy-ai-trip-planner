# Deployment checklist

[Developer guide](development.md) · [Troubleshooting](troubleshooting.md)

## Free preview deployment

First [configure Supabase and OpenRouter](quickstart.md#connect-live-services). Keep development and production secrets separate.

1. Push the project to a Git repository, excluding .env, SQLite files and local reports. Use the repository root for both hosts. The hosted database needs migrations 001 through 003. Generate a random proxy secret and configure the same TRIPPY_PROXY_SECRET on both hosts.
2. Import [render.yaml](../render.yaml) as a Render Blueprint. Supply the Supabase URL, publishable key, server secret and OpenRouter key using Render's environment settings. Set FRONTEND_ORIGIN to the exact Vercel production origin, for example https://your-project.vercel.app. If the URL is pending, start with https://example.invalid and update it before testing. Leave PLACE_CACHE_PATH unset. Add POSTHOG_PROJECT_KEY and POSTHOG_HOST on Render to enable monitoring. Check /health after deployment.
3. Configure [Turnstile on the frontend hostname](#quotas-and-the-production-gateway). On Vercel set VITE_API_ORIGIN to the Render HTTPS origin without /api. Deploy using [vercel.json](../vercel.json). Add the Vercel origin with trailing slash to Supabase Auth redirects. Use a stable origin for previews. Rebuild if the API URL changes.
4. Test a cold start, sign-in, private trip isolation, an edit and a replan before inviting testers. The Render free instance can sleep and unsaved previews are process-local. Use a single instance. CORS is not an abuse control. Check the [active limits](#abuse-controls-on-the-free-render-instance) and review provider quotas. The local quality dashboard is excluded from the web build.

## Google sign-in

Use the [Supabase Google setup guide](https://supabase.com/docs/guides/auth/social-login/auth-google). Configure the Google OAuth web client with the Supabase callback URL, save the client ID and secret in Supabase Auth and enable Google. Add the exact app origins with a trailing slash to the Supabase redirect allowlist, including http://127.0.0.1:5173/ for development. The browser uses PKCE and the publishable key. Keep client secrets out of the frontend. Guest trips remain separate and return on sign-out in the original browser.

## Daily OpenRouter guard

Every live completion, including retries and five-day batches, reserves $0.12 in Supabase before dispatch, with a shared $10 ceiling per UTC day. The reservation covers the current GLM Flash model context at the configured maximum provider prices. Successful usage reports release the difference. Missing usage, timeouts and failed settlements conservatively retain the reservation. A database outage blocks dispatch. If changing models, review the context window, token prices, output limit and database reservation together.

This guard covers requests made by Trippy through this Supabase project. For protection outside the app, use a dedicated [OpenRouter key](https://openrouter.ai/settings/keys) with a $10 daily reset. Other keys, purchases and third-party use are separate.

## Quotas and the production gateway

Apply 003_ai_quotas.sql after 002. Run supabase/tests/ai_quotas.sql in an isolated test transaction. Each outbound OpenRouter attempt (including corrections, five-day batches and replans) reserves one call and part of the global $10 budget. Failures after admission still count. Daily limits reset at midnight UTC. Google accounts get 50 calls per user ID. All other sessions share 20 per public IP, so a shared network can hit the cap together. Only a keyed digest of that IP is stored in the quota table. Old counters are pruned on the next admission.

Set the same randomly generated TRIPPY_PROXY_SECRET (at least 32 random bytes) on Render and Vercel. Deploy Vercel first. The browser calls /api on its own origin. Only /health is public directly on Render. Vercel forwards selected headers and supplies the trusted guest identifier. Opening the Vercel API directly still requires a valid session for trips.

For Turnstile, create a Managed widget for the production frontend hostname. Add VITE_TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY together in Vercel production and redeploy. Missing either key blocks guest signup and AI planning. The gateway checks the token and hostname, with separate signup and plan actions. Session renewal and manual edits do not require a new challenge. The local Vite proxy is development-only.

### Abuse controls on the free Render instance

Live requests through the gateway share 60 requests per minute and five anonymous signup attempts per hour per hashed IP. Health checks are exempt. The limits apply to Trippy's API. Supabase Auth has its own limits for direct requests. AI generation allows one active request per Google account or guest network, five overall and five model attempts per minute per identity, including retries. Short windows use bounded process memory and reset on restart. Daily quotas and spending reservations persist in Supabase.

Set AI_DISABLED=true in Render and redeploy to pause planning while keeping saved trips accessible. Remove it or set it to false to resume. PostHog receives api_rate_limited at most once every five minutes per process for backend HTTP 429 responses. Check the production OpenRouter key's independent spending limit in the provider dashboard. Avoid raising an existing lower cap.

## Credential checks

Run `pnpm check:secrets` before sharing project files. The production web build and Render build run this check automatically. It scans source and built assets for common credential patterns and known configured values without printing matches. It skips local environment files, dependencies, SQLite and tool state. It cannot inspect Git history, remote logs or external dashboards. Keep the server-only .env outside Git and never put credentials in VITE_ variables. Keep TRIPPY_PROXY_SECRET and TURNSTILE_SECRET_KEY server-side.
