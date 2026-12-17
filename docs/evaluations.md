# Can Trippy find the right place when search fails?

[Planner](../README.md) · [Run the tests](development.md#checking-attraction-accuracy-and-the-trip-flow) · [Source fixtures](../backend/eval-live.ts)

[Live OpenRouter comparison](model-comparison.md) · [Latest offline results](https://github.com/Lior-Altarescu/trippy-ai-trip-planner/actions/workflows/evals.yml)

## Two outage scenarios

On December 17, 2026, the [failover test](../backend/eval-failover.ts) ran two separate processes against a disposable SQLite cache. Production uses Supabase. This test isolates retrieval and cache recovery from production data.

1. **Cold start** — Force Photon to fail and allow OpenFreeMap requests. All six landmarks passed.
2. **Restart** — Block venue network requests and reuse only the disk cache. Three persistent cache hits, one per city, recovered all six landmarks. No provider calls succeeded or were needed.

Each match must have the expected OpenStreetMap ID, name and category and fall within a landmark-specific radius. The distances below are offsets from fixed reference coordinates, not walking distances or surveyed entrance accuracy.

| City | Expected OpenStreetMap record | Cold start | Restart | Allowed offset |
| --- | --- | ---: | ---: | ---: |
| Tel Aviv | [Tel Aviv Museum of Art](https://www.openstreetmap.org/relation/15690216) | 4 m | 4 m | 200 m |
| Tel Aviv | [Bograshov Beach](https://www.openstreetmap.org/way/183536461) | 10 m | 10 m | 150 m |
| Rome | [Colosseum](https://www.openstreetmap.org/relation/1834818) | 16 m | 16 m | 150 m |
| Rome | [Roman Forum](https://www.openstreetmap.org/relation/1841080) | 25 m | 25 m | 250 m |
| Paris | [Eiffel Tower](https://www.openstreetmap.org/way/5013364) | 4 m | 4 m | 100 m |
| Paris | [The Cluny Museum](https://www.openstreetmap.org/way/56640163) | 6 m | 6 m | 120 m |

Run `pnpm eval:failover` to repeat both phases. The first phase requires network access. Neither phase calls OpenRouter. The requests explicitly name these landmarks, so the results measure targeted retrieval in three cities. They cannot establish general attraction recall or recommendation quality.

## Offline regression results

The December 17 snapshot is reproducible at [7728db6](https://github.com/Lior-Altarescu/trippy-ai-trip-planner/commit/7728db6fc0e9c32b21d6641843e4a87482e34b1b). See the [29-metric run](https://github.com/Lior-Altarescu/trippy-ai-trip-planner/actions/runs/50037752772) and the [separate integration tests](https://github.com/Lior-Altarescu/trippy-ai-trip-planner/actions/runs/50037752826). Provider failover and paid benchmarks run separately from CI.

The [offline suite](../backend/eval.ts) uses frozen and synthetic records, scripted model replies and in-memory trips. Each row counts assertions within a metric. Run `pnpm eval` to repeat the checks without API credentials.

| Metric | Assertions passed |
| --- | ---: |
| Rome landmark identity and position | 2/2 |
| Paris landmark identity and position | 2/2 |
| Labeled venue recall | 5/5 |
| Wrong country, distance, duplicate and swapped-axis rejection | 5/5 |
| Explicit interest ranked first | 1/1 |
| Reject unknown IDs, repeated stops and invented metadata | 5/5 |
| Reject insufficient coverage | 1/1 |
| Protect fixed bookings and reserve arrival time | 4/4 |
| Reject impossible fixed walks and missing travel gaps | 2/2 |
| Routing outage reserves an explicitly estimated walk | 4/4 |
| Grounded trip creation | 1/1 |
| Saved stop and alternative identities | 5/5 |
| Full-precision longitude and latitude | 5/5 |
| Map pins match the scheduled venues | 2/2 |
| Guest isolation | 2/2 |
| Preview without mutation | 2/2 |
| Replan inserts the routed walk before the second visit | 3/3 |
| Reject changed preview coordinates | 2/2 |
| Save only the approved day | 4/4 |
| Walking time and distance survive saving and match the map | 2/2 |
| Calendar export covers every stop and stays private | 5/5 |
| Published hours cover the entire visit | 5/5 |
| Preferences rank nearby replacements without duplicate identities | 2/2 |
| Non-owner cannot edit stops | 1/1 |
| Kept visit survives regeneration at the same time | 8/8 |
| Reorder recalculates travel | 4/4 |
| Removal preserves a valid day | 4/4 |
| Replace from trusted alternatives during provider outage | 5/5 |
| Delete and confirm absence | 2/2 |

## Where the other tests fit

- [Gateway tests](../backend/gateway.test.ts) simulate Turnstile responses. A live challenge still needs an interactive browser check.
- [Rate and concurrency tests](../backend/limits.test.ts) check admission, slot cleanup and the emergency switch.
- [Local database tests](../backend/operations.test.ts) exercise Postgres transactions and cache persistence with a simulated provider. The [quota SQL test](../supabase/tests/ai_quotas.sql) checks both daily limits in a transaction that rolls back.
- [Live browser tests](../e2e/live.mjs) use actual model replies and two guest sessions. They exercise persistence, ownership and replanning. [Calendar tests](../e2e/editor.ts) simulate Google authorization and event insertion.
