# Security policy

Report problems affecting the current main branch through [GitHub private reporting](https://github.com/Lior-Altarescu/trippy-ai-trip-planner/security/advisories/new). Include the revision, expected behavior, and a minimal example using synthetic trips. Omit tokens, account details, and real itineraries. If a credential leaks, revoke it at its provider before removing it from code.

## Contributor checks

Pull requests run tests, offline planner evaluations, dependency review, a full pnpm audit and a redacted Git history scan. Use standard GitHub-hosted Linux runners on this public repository. Keep actions pinned to commit hashes, permissions read-only and fork jobs separate from staging credentials. Never run untrusted contributions in a privileged workflow. The scheduled Scorecard report stays in the workflow summary.

## Deployment

- Keep Render and Vercel production deployments on main. Keep production secrets out of previews. Restrict Git integrations to this repository and review any permission increase.
- Use the staging environment for the scheduled Supabase test account. Use a publishable key and user sessions for trip access. Verify row-level isolation and quota migrations against disposable data.
- Keep OpenRouter, proxy, Turnstile and Supabase secret keys on the server. Treat model input and retrieved text as untrusted. Preserve strict candidate validation, request limits, spending caps and the AI kill switch.
- Keep analytics limited to operational metrics. Never send raw prompts, destinations, user identifiers or request bodies. Test with local ingestion before changing masking or opt-out behavior.

See [deployment](docs/deployment.md) and [development](docs/development.md).
