import type { calendarEvents } from "./calendar";
import { checkHours } from "./hours";
import { rank } from "./visits";
// Offline contract eval. The first two labels are frozen Photon records from
// Tel Aviv. The other records are synthetic controls, not live venue claims.
import { isDeepStrictEqual as equal } from "node:util";
import { ZodError } from "zod";
import { api } from "./app";
import { DiscoveryError, retrievePlaces } from "./place-retriever";
import {
  ground,
  openRouter,
  scheduleWalks,
  validate,
  type Brief,
} from "./planner";
import { memory, type Trip } from "./storage";
import { distance, walkingLegs, type Route } from "./places";

const labels = [
  [
    "Tel Aviv Museum of Art",
    "relation/15690216",
    "Sightseeing",
    [34.7854473, 32.0781046],
  ],
  ["Bograshov Beach", "way/183536461", "Outdoors", [34.7657867, 32.0778546]],
  ["Test Garden", "node/101", "Outdoors", [34.782, 32.081]],
  ["Test Café", "node/102", "Food & drinks", [34.781, 32.077]],
  ["Test Gallery", "way/103", "Sightseeing", [34.786, 32.08]],
] as const;
function feature(
  name: string,
  osm: string,
  tag: string,
  coordinates: number[],
  countrycode = "IL",
) {
  const [osm_key, osm_value] = tag.split(":");
  return {
    properties: {
      name,
      osm_type: osm[0],
      osm_id: Number(osm.slice(1)),
      osm_key,
      osm_value,
      countrycode,
    },
    geometry: { coordinates },
  };
}
const rows = [
  feature(
    "Tel Aviv Museum of Art",
    "R15690216",
    "tourism:museum",
    [34.7854473, 32.0781046],
  ),
  feature(
    "Bograshov Beach",
    "W183536461",
    "natural:beach",
    [34.7657867, 32.0778546],
  ),
  feature("Test Garden", "N101", "leisure:garden", [34.782, 32.081]),
  feature("Test Café", "N102", "amenity:cafe", [34.781, 32.077]),
  feature("Test Gallery", "W103", "tourism:gallery", [34.786, 32.08]),
  feature("Wrong country", "N104", "tourism:museum", [34.78, 32.08], "FR"),
  feature("Swapped axes", "N105", "tourism:museum", [32.08, 34.78]),
  feature("Out of range", "N106", "leisure:garden", [35.83, 32.08]),
  feature("Test Cafe", "N107", "amenity:cafe", [34.781, 32.077]),
  feature("Duplicate ID", "N101", "leisure:garden", [34.782, 32.081]),
];
const brief: Brief = {
  destination: "Tel Aviv",
  start: "2027-04-03",
  end: "2027-04-04",
  currency: "USD",
  preferences: "Tel Aviv Museum of Art, beaches",
};
const retrieve: typeof retrievePlaces = (b, days, _, revision) =>
  retrievePlaces(
    b,
    days,
    async (_city, tags) =>
      rows.filter(({ properties: p }) =>
        tags.includes(p.osm_key + ":" + p.osm_value),
      ),
    revision,
  );

const report: { name: string; passed: number; total: number }[] = [];
let metrics = 0,
  failed = 0;
function score(name: string, checks: boolean[]) {
  const passed = checks.filter(Boolean).length;
  report.push({ name, passed, total: checks.length });
  const ok = checks.length > 0 && passed === checks.length;
  metrics++;
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}  ${passed}/${checks.length}`);
}
function answer(
  candidates: { name: string; placeId: number }[],
  preview: boolean,
) {
  const pick = (index: number) => ({
    placeId: candidates.find((c) => c.name === labels[index][0])?.placeId,
    reason: "Fixture",
  });
  return {
    days: (preview ? [2] : [0, 1]).map((i) => ({
      activities: [
        {
          ...pick(i),
          flexible: false,
          meal: null,
          startHour: 10,
          durationHours: 1,
          costCents: 500,
        },
        ...(preview
          ? [
              {
                ...pick(4),
                flexible: true,
                meal: null,
                startHour: 11,
                durationHours: 1,
                costCents: 400,
              },
            ]
          : []),
      ],
    })),
    recommendations: preview ? [] : [2, 3, 4].map(pick),
  };
}

async function run() {
  // Frozen search results include a same-name pedestrian way at the Colosseum.
  // Match the attraction itself, not the closest text match or a nearby street.
  for (const test of [
    {
      city: "Rome",
      names: ["Colosseum", "Roman Forum"],
      expected: ["relation/1834818", "relation/1841080"],
      points: [
        [12.4922, 41.8902],
        [12.4865, 41.8915],
      ] as [number, number][],
      records: [
        feature(
          "Colosseum",
          "W215801333",
          "highway:pedestrian",
          [12.491903, 41.8909421],
          "IT",
        ),
        feature(
          "Colosseum",
          "R1834818",
          "historic:archaeological_site",
          [12.4923841, 41.8902572],
          "IT",
        ),
        feature(
          "Roman Forum",
          "R1841080",
          "tourism:attraction",
          [12.4867296, 41.8916414],
          "IT",
        ),
      ],
    },
    {
      city: "Paris",
      names: ["Eiffel Tower", "The Cluny Museum"],
      expected: ["way/5013364", "way/56640163"],
      points: [
        [2.2945, 48.8583],
        [2.3436, 48.8507],
      ] as [number, number][],
      records: [
        feature(
          "Eiffel Tower",
          "N3422228434",
          "information:screen",
          [2.2943909, 48.8587851],
          "FR",
        ),
        feature(
          "Eiffel Tower",
          "W5013364",
          "man_made:tower",
          [2.2945006, 48.8582599],
          "FR",
        ),
        feature(
          "The Cluny Museum",
          "W56640163",
          "tourism:museum",
          [2.3435643, 48.8506495],
          "FR",
        ),
      ],
    },
  ]) {
    const local = {
      ...brief,
      destination: test.city,
      preferences: test.names.join(", "),
      end: brief.start,
    };
    const found = await retrievePlaces(
      local,
      1,
      async (_city, tags) =>
        test.records.filter(({ properties: p }) =>
          tags.includes(p.osm_key + ":" + p.osm_value),
        ),
      { context: local.preferences, exclude: [] },
    );
    score(
      test.city + " landmark identity and position",
      test.names.map((name, i) =>
        found.some(
          (c) =>
            c.name === name &&
            c.category === "Sightseeing" &&
            c.place.osm === test.expected[i] &&
            distance(c.place.point, test.points[i]) < 150,
        ),
      ),
    );
  }
  const pool = await retrieve(brief, 2);
  score(
    "Labeled venue recall",
    labels.map(([name]) => pool.some((c) => c.name === name)),
  );
  score(
    "Wrong country, distance, duplicate and swapped-axis rejection",
    rows
      .slice(labels.length)
      .map(
        (row) =>
          !pool.some((candidate) => candidate.name === row.properties.name),
      ),
  );
  score("Explicit interest ranked first", [pool[0].name === labels[0][0]]);
  const valid = answer(
    pool.map((p, i) => ({ ...p, placeId: i + 1 })),
    false,
  );
  ground(brief, valid, pool, false); // A rejected valid baseline cannot pass the negative probes.
  const invalidSelections = [
    { placeId: 0 },
    { placeId: pool.length + 1 },
    { placeId: valid.days[1].activities[0].placeId },
    { name: "Fabricated" },
    { place: { point: [0, 0] } },
  ];
  score(
    "Reject unknown IDs, repeated stops and invented metadata",
    invalidSelections.map((change) => {
      const raw = structuredClone(valid);
      Object.assign(raw.days[0].activities[0], change);
      try {
        ground(brief, raw, pool, false);
        return false;
      } catch (error) {
        return (
          error instanceof ZodError ||
          (error instanceof Error && error.message === "Duplicate venue")
        );
      }
    }),
  );
  const unavailable = await retrievePlaces(brief, 2, async () => []).catch(
    (error) => error,
  );
  score("Reject insufficient coverage", [
    unavailable instanceof DiscoveryError,
  ]);

  const visits = [
    { name: "Gallery", startHour: 10, durationHours: 1, costCents: 0 },
    { name: "Museum", startHour: 11, durationHours: 1, costCents: 0 },
  ];
  const walk = { minutes: 6, meters: 400 };
  const fixed = scheduleWalks(visits, [true, false], [walk]);
  score("Protect fixed bookings and reserve arrival time", [
    fixed[0].startHour === 9,
    fixed[0].startMinute === 54,
    fixed[1].startHour === 11,
    fixed[1].startMinute === 0,
  ]);
  let impossible = false;
  try {
    scheduleWalks(visits, [false, false], [walk]);
  } catch (e) {
    impossible = e instanceof Error && e.message === "Invalid walking schedule";
  }
  let invalid = false;
  try {
    validate(
      { ...brief, end: brief.start },
      {
        days: [
          { activities: [visits[0], { ...visits[1], walkFromPrevious: walk }] },
        ],
      },
    );
  } catch (e) {
    invalid = e instanceof Error && e.message === "Invalid schedule";
  }
  score("Reject impossible fixed walks and missing travel gaps", [
    impossible,
    invalid,
  ]);
  const estimate = await walkingLegs([
    [2.34, 48.85],
    [2.345, 48.85],
  ]);
  const fallback = scheduleWalks(visits, [false, true], estimate);
  score("Routing outage reserves an explicitly estimated walk", [
    estimate[0].estimated === true,
    estimate[0].meters > 0,
    estimate[0].minutes > 0,
    fallback[1].startHour * 60 + fallback[1].startMinute ===
      660 + estimate[0].minutes,
  ]);
  const app = api(
    memory(),
    openRouter(
      "offline",
      "fixture",
      async (_url, init) => {
        const { messages } = JSON.parse(String(init.body));
        const { candidates, dayCount } = JSON.parse(messages[1].content);
        const content = JSON.stringify(answer(candidates, dayCount === 1));
        return Response.json({ choices: [{ message: { content } }] });
      },
      undefined,
      retrieve,
    ),
  );
  async function login() {
    const r = await app.request("/auth/anonymous", { method: "POST" });
    return ((await r.json()) as { access_token: string }).access_token;
  }
  const owner = await login(),
    other = await login();
  const send = (method: string, path: string, body?: unknown, token = owner) =>
    app.request("/trips" + path, {
      method,
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
  const created = await send("POST", "", brief);
  score("Grounded trip creation", [created.status === 201]);
  if (!created.ok) return;
  const trip = (await created.json()) as Trip;
  const path = "/" + trip.id;
  async function read() {
    return (await (await send("GET", path)).json()) as Trip;
  }
  const stored = await read();
  const stops = [
    ...stored.plan.itinerary.flatMap((d) => d.activities),
    ...(stored.plan.recommendations ?? []),
  ];
  score(
    "Saved stop and alternative identities",
    labels.map(
      ([name, id, category], i) =>
        stops[i]?.name === name &&
        stops[i]?.place?.osm === id &&
        stops[i]?.category === category,
    ),
  );
  score(
    "Full-precision longitude and latitude",
    labels.map((label, i) => equal(stops[i]?.place?.point, label[3])),
  );
  const day = path + "/days/" + brief.start;
  async function pinMatches(date: string, index: number) {
    const route = (await (
      await send("GET", path + "/days/" + date + "/route")
    ).json()) as Route;
    return (
      route.places?.length === (index === 2 ? 2 : 1) &&
      route.places[0]?.name === labels[index][0] &&
      equal(route.places[0].point, labels[index][3])
    );
  }
  score("Map pins match the scheduled venues", [
    await pinMatches(brief.start, 0),
    await pinMatches(brief.end, 1),
  ]);
  score("Guest isolation", [
    (await send("GET", path, undefined, other)).status === 404,
    (await send("GET", day + "/route", undefined, other)).status === 404,
  ]);
  const preview = (await (
    await send("POST", day, { instruction: "Visit Test Garden" })
  ).json()) as Trip["plan"]["itinerary"][number];
  score("Preview without mutation", [
    preview.activities?.[0]?.place?.osm === labels[2][1],
    equal(await read(), trip),
  ]);
  const second = preview.activities[1];
  score("Replan inserts the routed walk before the second visit", [
    second.startHour === 11,
    second.startMinute === 6,
    equal(second.walkFromPrevious, walk),
  ]);
  const altered = structuredClone(preview.activities);
  altered[0].place!.point = [34.79, 32.079];
  const rejected = await send("PATCH", day, { activities: altered });
  score("Reject changed preview coordinates", [
    [400, 403, 409, 422].includes(rejected.status),
    equal(await read(), trip),
  ]);
  const saved = await send("PATCH", day, { activities: preview.activities });
  const after = await read();
  score("Save only the approved day", [
    saved.ok,
    equal(after.plan.itinerary, [
      { date: preview.date, activities: preview.activities },
      trip.plan.itinerary[1],
    ]),
    after.plan.recommendations?.length === 1 &&
      !after.plan.recommendations.some((r) => r.place?.osm === labels[2][1]),
    await pinMatches(brief.start, 2),
  ]);
  const savedRoute = (await (
    await send("GET", day + "/route")
  ).json()) as Route;
  score("Walking time and distance survive saving and match the map", [
    equal(after.plan.itinerary[0].activities[1].walkFromPrevious, walk),
    equal(savedRoute.legs[0], walk),
  ]);
  const exported = await send("GET", path + "/calendar");
  const { events } = (await exported.json()) as {
    events: ReturnType<typeof calendarEvents>;
  };
  const exportStops = after.plan.itinerary.flatMap((d) => d.activities);
  score("Calendar export covers every stop and stays private", [
    exported.ok,
    equal(
      events?.map((event) => event.summary),
      exportStops.map((stop) => stop.name),
    ),
    new Set(events?.map((event) => event.id)).size === exportStops.length,
    events?.every((event) => event.start.timeZone === "Asia/Jerusalem"),
    (await send("GET", path + "/calendar", undefined, other)).status === 404,
  ]);
  const base = after.plan.itinerary[0],
    first = base.activities[0];
  score("Published hours cover the entire visit", [
    checkHours("09:00-11:00", base.date, first) === "open",
    checkHours("09:00-10:30", base.date, first) === "closed",
    checkHours(undefined, base.date, first) === "unknown",
    checkHours("off", base.date, first) === "closed",
    checkHours("24/7", base.date, first) === "open",
  ]);
  const candidate = {
    name: "Coffee Lab",
    category: "Food & drinks" as const,
    place: { ...first.place!, osm: "node/999", kind: "cafe" },
  };
  const ranked = rank(
    { ...after, brief: { ...brief, preferences: "coffee" } },
    base,
    0,
    [
      {
        ...candidate,
        name: "Generic",
        place: { ...candidate.place, osm: "node/998", kind: "restaurant" },
      },
      candidate,
      candidate,
      { ...candidate, name: "Duplicate", place: first.place! },
    ],
  );
  score("Preferences rank nearby replacements without duplicate identities", [
    ranked.length === 2,
    ranked[0]?.name === candidate.name,
  ]);
  const edit = (action: string, name = first.name, index = 0, osm?: string) =>
    send("POST", day + "/edit", { action, index, name, osm });
  score("Non-owner cannot edit stops", [
    (
      await send(
        "POST",
        day + "/edit",
        { action: "keep", index: 0, name: first.name },
        other,
      )
    ).status === 404,
  ]);
  const kept = await edit("keep");
  const locked = await read();
  const newPreview = await send("POST", day, {
    instruction: "Visit Test Garden",
  });
  const proposal = (await newPreview.json()) as typeof base;
  score("Kept visit survives regeneration at the same time", [
    kept.ok,
    locked.plan.itinerary[0].activities[0].locked === true,
    newPreview.ok,
    proposal.activities?.filter((a) => a.name === first.name).length === 1,
    proposal.activities?.[0].locked === true,
    proposal.activities?.[0].startHour === first.startHour,
    (await edit("remove")).status === 422,
    equal(await read(), locked),
  ]);
  await edit("keep");
  const moved = await edit("down");
  const reordered = (await read()).plan.itinerary[0].activities;
  score("Reorder recalculates travel", [
    moved.ok,
    reordered[1]?.name === first.name,
    !reordered[0]?.walkFromPrevious,
    !!reordered[1]?.walkFromPrevious?.minutes,
  ]);
  const removed = await edit("remove", first.name, 1);
  const remaining = (await read()).plan.itinerary[0].activities;
  score("Removal preserves a valid day", [
    removed.ok,
    remaining.length === 1,
    !remaining[0]?.walkFromPrevious,
    (await edit("remove", remaining[0].name)).status === 422,
  ]);
  const options = (await (await edit("options", remaining[0].name)).json()) as {
    place: { osm: string };
  }[];
  const forged = await edit("replace", remaining[0].name, 0, "node/000");
  const swapped = await edit(
    "replace",
    remaining[0].name,
    0,
    options[0]?.place.osm,
  );
  const final = await read();
  score("Replace from trusted alternatives during provider outage", [
    options.length === 1,
    forged.status === 409,
    swapped.ok,
    final.plan.itinerary[0].activities[0].place?.osm === options[0]?.place.osm,
    equal(final.plan.itinerary[1], after.plan.itinerary[1]),
  ]);
  score("Delete and confirm absence", [
    (await send("DELETE", path)).status === 204,
    (await send("GET", path)).status === 404,
  ]);
}

// The route endpoint may request optional Wikidata enrichment. Never reach
// public providers from this process, even when credentials are configured.
process.env.PLACE_CACHE_PATH = ":memory:";
const original = globalThis.fetch;
try {
  globalThis.fetch = Object.assign(
    async (url: Parameters<typeof fetch>[0]) =>
      String(url).includes(
        "/routed-foot/route/v1/driving/34.782,32.081;34.786,32.08",
      )
        ? Response.json({
            waypoints: [{ distance: 0 }, { distance: 0 }],
            routes: [
              {
                legs: [{ duration: 355, distance: 400 }],
                geometry: { coordinates: [labels[2][3], labels[4][3]] },
              },
            ],
          })
        : new Response(null, { status: 503 }),
    { preconnect: original.preconnect },
  );
  await run();
} catch (error) {
  failed++;
  metrics++;
  console.error("FAIL  Evaluation aborted", error);
} finally {
  globalThis.fetch = original;
}
console.log(`${metrics - failed}/${metrics} offline metrics passed`);
if (failed) process.exitCode = 1;

await Bun.write(
  ".trippy-evals.json",
  JSON.stringify({ at: new Date(), metrics, failed, report }),
);
