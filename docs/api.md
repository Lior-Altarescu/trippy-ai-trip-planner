# API examples

[Developer guide](development.md) · [Troubleshooting](troubleshooting.md)

## Try the API

Start [demo mode](quickstart.md#demo-without-credentials) and run this in a second terminal. Use the loopback API directly. Production protects guest signup and planning with Turnstile. Keep the token private.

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

The create request returns a trip with an ID, brief and itinerary. The final request lists the trip. Restart the demo to clear it.

Use the same bearer token for all trip requests. GET /trips returns up to 50 recent trips. GET /trips/:id reads one. PUT /trips/:id takes a full replacement brief and regenerates the itinerary. Failed generations leave the previous trip untouched. DELETE /trips/:id removes it.

Dates are inclusive with no fixed duration limit. End dates must be on or after start dates. Live plans use one model request per five-day batch, plus possible retries. Later batches exclude previously scheduled venues. The full itinerary is validated before saving. Large ranges take longer, cost more and can exhaust available venues. Travelers and budget are optional. Estimates default to USD per person. API clients may provide travelers, budgetCents and currency (USD, EUR, GBP or ILS). Transport and lodging are excluded. Places, hours and prices are unverified.

## Destination lookup

GET /cities?q=Tel%20aviv returns up to six cities ranked by population. Use the selected name as destination and its numeric GeoNames ID as cityId. The server checks both and supplies the country and coordinates to the planner. For older API clients sending only an exact city name, the most populous match wins. The browser requires a selection.

City data comes from [GeoNames](https://www.geonames.org/) via [all-the-cities](https://www.npmjs.com/package/all-the-cities), normalized and ranked locally. The directory is a snapshot, so some small places, spelling variants and recent renames may be missing. Run `node e2e/cities.mjs` to test autocomplete.
