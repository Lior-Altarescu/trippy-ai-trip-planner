# Trippy documentation plan

**Goal** — A portfolio reviewer can see a trip, trace one engineering decision to its test and run a local example without credentials. A contributor can find the detailed setup without reading the whole README.

## 1. Shorten the first visit

- Lead the [README](../README.md) with the live app, CI badges, a current itinerary screenshot and one request a visitor can try. Show the key-free demo commands immediately below the screenshot.
- Keep one architecture diagram and a short results table visible. Move the schema, spending race and Turnstile sequence into linked guides. Preserve existing section anchors so links from GitHub issues and project notes still work.
- **Done when** a new reader can find the demo, setup and latest evaluation run in the first two screens on desktop and mobile.

## 2. Walk through one planning decision

- Build a worked example from a frozen [evaluation fixture](../backend/eval.ts). Follow a place from its OSM identity to a numbered candidate, model selection, walking-time check and final map pin.
- Show a rejected proposal next to its corrected schedule. Mark scripted replies and estimated walks explicitly. Link each step to the implementation and test.
- **Done when** the example reproduces with `pnpm eval` and contains no private prompts, account data or production traces.

## 3. Make results easy to audit

- Link the [evaluation report](evaluations.md) to a specific commit and workflow run for each published snapshot. Keep historical provider measurements separate from current offline CI results.
- Add a small rubric for live itinerary quality covering preference fit, repeated places and feasible days. Record sample size, model version, cost and failure examples only after running a deliberate benchmark.
- **Done when** each headline result has a date, denominator, reproducible command and an explicit limitation. Keep billable checks opt-in.

## 4. Test the contributor experience

- Split the [developer guide](development.md) into a local quick start, API examples, deployment checklist and troubleshooting notes. Include cold starts, expired sessions, Turnstile failures and HTTP 429 responses.
- Verify each local mode from a clean checkout. Add a local-only Markdown link and heading check to the existing tests workflow, with no external link crawler or hosted service.
- **Done when** the demo works without an environment file, the API example creates and reads a trip, and an intentionally broken local link fails CI.
