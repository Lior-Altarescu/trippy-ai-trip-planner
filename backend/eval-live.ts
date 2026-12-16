import { cacheStats } from "./place-cache";
// Opt-in provider check. Expected OSM identities and approximate landmark
// locations are independent of the results returned during this run.
import { ProviderUnavailable, retrievePlaces } from "./place-retriever";
import { distance } from "./places";
const phase = process.env.TRIPPY_EVAL_PHASE;
if (
  phase === "offline" &&
  !process.env.PLACE_CACHE_PATH &&
  !process.env.SUPABASE_SECRET_KEY
)
  throw Error("Supabase credentials required for cache verification");
let blocked = 0;
if (phase) {
  const network = globalThis.fetch;
  globalThis.fetch = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (
        process.env.SUPABASE_URL &&
        url.origin === new URL(process.env.SUPABASE_URL).origin &&
        url.pathname.startsWith("/rest/v1/")
      )
        return network(input, init);
      if (phase === "offline" || url.hostname === "photon.komoot.io") {
        blocked++;
        throw Error("Simulated provider outage");
      }
      return network(input, init);
    },
    { preconnect: network.preconnect },
  );
}
const cases: [string, string, string, [number, number], number][] = [
  [
    "Tel Aviv",
    "Tel Aviv Museum of Art",
    "relation/15690216",
    [34.7866, 32.0776],
    200,
  ],
  ["Tel Aviv", "Bograshov Beach", "way/183536461", [34.7658, 32.0779], 150],
  ["Rome", "Colosseum", "relation/1834818", [12.4922, 41.8902], 150],
  ["Rome", "Roman Forum", "relation/1841080", [12.4865, 41.8915], 250],
  ["Paris", "Eiffel Tower", "way/5013364", [2.2945, 48.8583], 100],
  ["Paris", "The Cluny Museum", "way/56640163", [2.3436, 48.8507], 120],
];
let passed = 0,
  unavailable = false;
for (const destination of new Set(cases.map((c) => c[0]))) {
  const targets = cases.filter((c) => c[0] === destination);
  try {
    const venues = await retrievePlaces(
      {
        destination,
        preferences: targets.map((c) => c[1]).join(", "),
        start: "2027-04-03",
        end: "2027-04-03",
        currency: "USD",
      },
      1,
    );
    for (const [, name, id, point, tolerance] of targets) {
      const match = venues.find((v) => v.place.osm === id);
      const meters = match
        ? Math.round(distance(point, match.place.point))
        : Infinity;
      const ok =
        match?.name === name &&
        meters <= tolerance &&
        match.category ===
          (name === "Bograshov Beach" ? "Outdoors" : "Sightseeing");
      if (ok) passed++;
      console.log(
        ok ? "PASS" : "FAIL",
        destination,
        name,
        id,
        match ? match.name + " (" + meters + " m)" : "missing from shortlist",
      );
    }
  } catch (e) {
    if (e instanceof ProviderUnavailable) {
      unavailable = true;
      console.error(
        "BLOCKED  Place discovery is unavailable. Stopping live checks.",
      );
      break;
    }
    console.error(
      "FAIL",
      destination,
      e instanceof Error ? e.message : "lookup failed",
    );
  }
}
if (!unavailable)
  console.log(passed + "/" + cases.length + " landmark checks passed");
if ((phase === "cold" && !blocked) || (phase === "offline" && blocked))
  throw Error("Unexpected network behavior in " + phase + " phase");
if (unavailable) process.exitCode = 2;
else if (passed !== cases.length) process.exitCode = 1;

console.log("Venue cache", cacheStats());
if (cacheStats()?.errors) process.exitCode = 1;
