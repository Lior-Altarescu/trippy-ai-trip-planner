# Troubleshooting

[Local setup](quickstart.md) · [API examples](api.md) · [Deployment](deployment.md)

| Symptom | What to check |
| --- | --- |
| First request stalls | The free Render instance can sleep. Open `/api/health` on the frontend origin, wait for a healthy response and retry once. Locally, match Vite’s `API_PORT` to the [selected mode](quickstart.md#choose-a-mode). |
| Session expired or HTTP 401 | The client attempts a refresh. Reopen the original browser profile for guest trips or sign in again with the original Google account. Clearing storage can permanently lose guest access. |
| Verification failed or HTTP 403 | Use the frontend rather than the Render URL. Confirm the Turnstile widget allows the frontend hostname, both keys belong to the same widget and the action matches signup or planning. A new attempt needs a fresh token. |
| HTTP 429 | Respect `Retry-After` for a short limit. A daily AI quota resets at midnight UTC. Retries and five-day batches count as calls. See [quotas](deployment.md#quotas-and-the-production-gateway). |
| Preview expired or HTTP 409 | Reopen the current trip and request a fresh preview. A restart or another edit invalidates the previous preview. |
| HTTP 424 | The retriever found too few mapped venues. Try a shorter visit or a different destination. The previous itinerary remains saved. |
| HTTP 503 | Check the backend logs for missing configuration, a paused planner, database connectivity or a provider outage. Never put server secrets in browser variables. |
| Calendar authorization denied | Confirm the Calendar API is enabled for the OAuth client project and the account is eligible. Google may show a warning while verification is pending. |
