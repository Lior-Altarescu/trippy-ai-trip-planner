# Local quick start

[Developer guide](development.md) · [Troubleshooting](troubleshooting.md)

## Demo without credentials

Use Node.js 24, Bun 1.4.3 and pnpm 10.33.0. The demo needs neither Docker nor an environment file. From the repository root, start the API in one terminal.

```sh
pnpm install --frozen-lockfile
pnpm demo
```

In a second terminal, run `pnpm web` and visit [the planner](http://127.0.0.1:5173/). Select Rome, pick dates, plan and reopen the saved sample trip. Restarting the demo clears its data. To check persistence without a browser, follow the [API example](api.md#try-the-api).

## Choose a mode

Stop the previous API and Vite processes before switching. Use separate browser profiles to avoid mixing sessions.

| Backend | Web server | What you need |
| --- | --- | --- |
| `pnpm demo` | `pnpm web` | Sample data in memory on port 3001 |
| `pnpm local` | `API_PORT=3002 pnpm web` | Local Supabase and Docker, sample data |
| `pnpm hosted` | `API_PORT=3003 pnpm web` | Hosted Supabase, real accounts and sample data |
| `pnpm start` | `pnpm web` | Hosted Supabase, real venue providers and billable OpenRouter requests on port 3001 |

## Local Supabase

With Docker running, run `pnpm db:start` once to start PostgreSQL, Auth and the REST API. The CLI applies migrations on the first start. Keep CLI output private as it can include local keys. The start script requests a loopback-only Docker network. Docker Desktop can override the binding. Check the reported addresses and stop the stack with `pnpm db:stop` when finished. The live app does not require local Docker.

Run `pnpm test:db` to exercise two real local anonymous users and check isolation. Each run creates two local Auth accounts and removes the test trip. Run `pnpm local` to serve the API on port 3002 with persistent local Supabase storage and sample itineraries. No OpenRouter key is required. Use port 3002 in the [API example](api.md). Keep the same session to retrieve your trips.

Stop the API with Ctrl+C and use `pnpm db:stop` to stop the stack while retaining local data. These commands do not configure a hosted project.

## Hosted Supabase with sample itineraries

Run `pnpm hosted` with SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in .env. Use port 3003 in the [API example](api.md). This mode creates real hosted users and trips with sample activities. Enable anonymous sign-in and apply migration 001 before starting this mode.

## Connect live services

1. For a new project only, enable Supabase anonymous sign-ins. Apply [001 trips](../supabase/migrations/001_trips.sql), [002 cache and budget](../supabase/migrations/002_cache_and_budget.sql) and [003 AI quotas](../supabase/migrations/003_ai_quotas.sql) in order.
2. If .env is missing, copy .env.example to .env and supply the Supabase URL, publishable key, OpenRouter key and OPENROUTER_MODEL=z-ai/glm-5.3-flash. Use the publishable key for user sessions. The backend also requires SUPABASE_SECRET_KEY for the service-only cache and daily ledger.
3. Stop the demo and run `pnpm start` or `pnpm dev`. Repeat the [API example](api.md). Each generation can incur charges. Live sessions return a refresh token. Use Supabase Auth to refresh expired access tokens.
4. Keep the server local until signup protection, request quotas and a spending cap are configured. Never commit .env or share tokens.

Run `pnpm check` and `pnpm test` for type checking and offline tests. Live Google sign-in requires enabling the provider in Supabase.
