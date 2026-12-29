import { monitor } from "./monitor";
import { localStore } from "./local";
import { test, expect } from "bun:test";
import { api } from "./app";
import { memory } from "./storage";
import { ground, sample, validate, openRouter } from "./planner";
const input = {
  destination: "Rome",
  start: "2027-01-01",
  end: "2027-01-01",
  travelers: 2,
  budgetCents: 5000,
  currency: "EUR" as const,
  preferences: "",
};
const activity = {
  name: "Tour",
  startHour: 10,
  durationHours: 2,
  costCents: 3000,
};
test("private create, read, update, rollback on failure and delete", async () => {
  const store =
    process.env.TEST_LOCAL_SUPABASE === "1" ? localStore() : memory();
  const app = api(store, (b: Parameters<typeof sample>[0]) => {
    if (b.preferences === "Fail") throw Error();
    return sample(b);
  });
  async function login() {
    return (
      (await (
        await app.request("/auth/anonymous", { method: "POST" })
      ).json()) as any
    ).access_token;
  }
  const owner = await login(),
    other = await login();
  const send = (method: string, path = "", token = owner, body?: unknown) =>
    app.request("/trips" + path, {
      method,
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
  expect((await app.request("/trips")).status).toBe(401);
  expect(
    (await send("POST", "", owner, { ...input, user_id: "other" })).status,
  ).toBe(400);
  const created = await send("POST", "", owner, input);
  expect(created.status).toBe(201);
  const { id, brief, plan } = (await created.json()) as any;
  const path = "/" + id;
  const outsider = await store.session(other);
  expect(outsider).not.toBeNull();
  expect(await outsider!.save({ brief, plan }, id)).toBeNull();
  expect(await outsider!.remove(id)).toBe(false);
  expect(await (await send("GET", "", other)).json()).toEqual([]);
  for (const method of ["GET", "DELETE", "PUT"])
    expect(
      (await send(method, path, other, method === "PUT" ? input : undefined))
        .status,
    ).toBe(404);
  expect(
    (await send("PUT", path, owner, { ...input, destination: "Paris" })).status,
  ).toBe(200);
  expect(
    (await send("PUT", path, owner, { ...input, preferences: "Fail" })).status,
  ).toBe(502);
  expect(await (await send("GET", path)).json()).toMatchObject({
    brief: { destination: "Paris" },
  });
  expect((await send("DELETE", path)).status).toBe(204);
  expect((await send("GET", path)).status).toBe(404);
});
test("reject incomplete, over-budget, overlapping or overnight plans", () => {
  expect(() => validate(input, { days: [] })).toThrow("day count");
  for (const a of [{ costCents: 5001 }, { startHour: 23 }])
    expect(() =>
      validate(input, { days: [{ activities: [{ ...activity, ...a }] }] }),
    ).toThrow();
  expect(() =>
    validate(input, { days: [{ activities: [activity, activity] }] }),
  ).toThrow("schedule");
});
const fixture = async () =>
  [1, 2, 3, 4].map((i) => ({
    name: "Museum " + i,
    category: "Sightseeing" as const,
    place: {
      kind: "museum",
      osm: "node/" + i,
      point: [12.49, 41.9] as [number, number],
    },
  }));
const choice = {
  placeId: 1,
  reason: "Art",
  meal: null,
  flexible: false,
  startHour: 10,
  durationHours: 2,
  costCents: 3000,
};
const reply = {
  days: [{ activities: [choice] }],
  recommendations: [2, 3, 4].map((placeId) => ({ placeId, reason: "Art" })),
};
test("only retrieved IDs supply identities, coordinates and categories", async () => {
  const pool = await fixture();
  const { plan } = ground(input, reply, pool, false);
  expect(plan.itinerary[0].activities[0]).toMatchObject(pool[0]);
  expect(plan.recommendations?.[0]).toMatchObject(pool[1]);
  for (const bad of [
    { placeId: 5 },
    { name: "Invented" },
    { placeId: 0 },
    { meal: "Dinner" },
  ])
    expect(() =>
      ground(
        input,
        { ...reply, days: [{ activities: [{ ...choice, ...bad }] }] },
        pool,
        false,
      ),
    ).toThrow();
  expect(() =>
    ground(
      input,
      {
        ...reply,
        days: [{ activities: [choice, { ...choice, startHour: 15 }] }],
      },
      pool,
      false,
    ),
  ).toThrow("Duplicate venue");
  expect(() =>
    ground(
      input,
      {
        ...reply,
        recommendations: [
          ...reply.recommendations,
          { placeId: 8, reason: "fake" },
        ],
      },
      pool,
      false,
    ),
  ).toThrow();
});
test("OpenRouter request and response with mocked network", async () => {
  const mock = async (_: unknown, init?: RequestInit) => {
    expect(
      JSON.parse(String(init?.body)).response_format.json_schema.schema
        .properties.days,
    ).toMatchObject({ minItems: 1, maxItems: 1 });
    expect(
      JSON.parse(String(init?.body)).response_format.json_schema.strict,
    ).toBe(true);
    return Response.json({
      choices: [
        {
          message: {
            content: JSON.stringify(reply),
          },
        },
      ],
    });
  };
  expect(
    (await openRouter("test", "test", mock, undefined, fixture)(input))
      .totalCents,
  ).toBe(3000);
});
test("AI monitoring records rejected outputs with usage but no trip content", async () => {
  const events: unknown[] = [];
  const mock = async (_: unknown, init?: RequestInit) =>
    Response.json({
      usage: { prompt_tokens: 120, completion_tokens: 72, cost: 0.003 },
      choices: [{ message: { content: JSON.stringify({ days: [] }) } }],
    });
  await expect(
    openRouter("secret", "test", mock, (e) => events.push(e), fixture)(input),
  ).rejects.toThrow();
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({
    $ai_is_error: true,
    $ai_error: "invalid_schema",
    $ai_input_tokens: 120,
    $ai_total_cost_usd: 0.003,
  });
  expect(JSON.stringify(events)).not.toContain("Rome");
});

test("PostHog receives a successful generation without travel details or credentials", async () => {
  const received = Promise.withResolvers<{
    event: string;
    properties: Record<string, unknown>;
  }>();
  const receiver = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const bytes = new Uint8Array(await req.arrayBuffer());
      const body = bytes[0] === 31 ? Bun.gunzipSync(bytes) : bytes;
      const [event] = JSON.parse(new TextDecoder().decode(body)).batch;
      received.resolve(event);
      return Response.json({ results: { [event.uuid]: { code: "ok" } } });
    },
  });
  try {
    const mock = async (_: unknown, init?: RequestInit) =>
      Response.json({
        usage: { prompt_tokens: 45, completion_tokens: 60, cost: 0.001 },
        choices: [
          {
            message: {
              content: JSON.stringify(reply),
            },
          },
        ],
      });
    const capture = monitor("phc_local", receiver.url.origin);
    await openRouter(
      "private-test-key",
      "test-model",
      mock,
      (event) => {
        const wider = { ...event, notes: "sensitive extra field" };
        capture(wider);
      },
      fixture,
    )({ ...input, preferences: "private preferences" }, "update_trip");
    const event = await received.promise;
    expect(event).toMatchObject({
      event: "$ai_generation",
      properties: {
        $ai_is_error: false,
        $ai_model: "test-model",
        $ai_input_tokens: 45,
        $ai_output_tokens: 60,
        $ai_total_cost_usd: 0.001,
        operation: "update_trip",
        $ai_trace_id: expect.any(String),
      },
    });
    for (const value of [
      "private-test-key",
      "private preferences",
      "sensitive extra field",
      input.destination,
      activity.name,
    ])
      expect(JSON.stringify(event)).not.toContain(value);
  } finally {
    await receiver.stop();
  }
});
test("day previews reserve other days' costs and saving only changes the selected day", async () => {
  const store = memory();
  const login = await store.login();
  const owner = await store.session(login.access_token);
  const brief = { ...input, end: "2027-01-02" };
  const plan = validate(brief, {
    days: [
      { activities: [activity] },
      { activities: [{ ...activity, costCents: 1000 }] },
    ],
  });
  const trip = await owner!.save({ brief, plan });
  const path = "/trips/" + trip!.id + "/days/" + brief.end;
  const replacement = { ...activity, name: "Museum", costCents: 1500 };
  const app = api(
    store,
    (b: Parameters<typeof sample>[0], operation?: string) => {
      expect(operation).toBe("replan_day");
      expect(b.budgetCents).toBe(2000);
      expect(b.start).toBe(brief.end);
      expect(b.preferences).toContain("Indoor");
      return validate(b, { days: [{ activities: [replacement] }] });
    },
  );
  const send = (method: string, body: unknown, token = login.access_token) =>
    app.request(path, {
      method,
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
  const other = await store.login();
  expect(
    (await send("POST", { instruction: "Indoor" }, other.access_token)).status,
  ).toBe(404);
  expect(
    (await send("PATCH", { activities: [replacement] }, other.access_token))
      .status,
  ).toBe(404);
  expect((await send("PATCH", { activities: [replacement] })).status).toBe(409);
  const result = await send("POST", { instruction: "Indoor" });
  expect(await result.json()).toEqual({
    date: brief.end,
    activities: [replacement],
  });
  expect((await send("PATCH", { activities: [activity] })).status).toBe(400);
  expect(await owner!.get(trip!.id)).toEqual(trip);
  expect((await send("PATCH", { activities: [replacement] })).status).toBe(200);
  expect((await send("PATCH", { activities: [replacement] })).status).toBe(409);
  const updated = await owner!.get(trip!.id);
  expect(updated!.plan.itinerary[0]).toEqual(plan.itinerary[0]);
  expect(updated!.plan.itinerary[1].activities).toEqual([replacement]);
  expect(updated!.plan.totalCents).toBe(4500);
});
test("unbudgeted trips keep extra ideas separate from scheduled places", async () => {
  const app = api(memory(), (b: Parameters<typeof sample>[0]) => {
    expect(b.budgetCents).toBeUndefined();
    expect(b.travelers).toBeUndefined();
    const idea = {
      name: "Escape room",
      category: "Fun & games",
      reason: "An indoor puzzle",
    };
    return validate(b, {
      days: [
        {
          activities: [
            { ...activity, category: "Sightseeing", reason: "Local history" },
          ],
        },
      ],
      recommendations: [idea, idea, { ...idea, name: "Tour" }],
    });
  });
  const login = await app.request("/auth/anonymous", { method: "POST" });
  const { access_token } = (await login.json()) as { access_token: string };
  const res = await app.request("/trips", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + access_token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      start: input.start,
      end: input.end,
      destination: "Rome",
    }),
  });
  expect(res.status).toBe(201);
  expect(await res.json()).toMatchObject({
    plan: {
      totalCents: 3000,
      recommendations: [{ name: "Escape room", category: "Fun & games" }],
    },
  });
});
test("city lookup and verification reject unlisted and mismatched destinations", async () => {
  const store = memory();
  const app = api(store, sample);
  const lookup = await app.request("/cities?q=Tel%20aviv");
  expect(await lookup.json()).toMatchObject([
    { id: 293397, name: "Tel Aviv", country: "Israel" },
  ]);
  const login = await store.login();
  const create = (destination: string, cityId?: number) =>
    app.request("/trips", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + login.access_token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ...input, destination, cityId }),
    });
  expect((await create("notarealcityxyz")).status).toBe(400);
  expect((await create("Rome", 293397)).status).toBe(400);
  expect(await (await create("tel aviv", 293397)).json()).toMatchObject({
    brief: { destination: "Tel Aviv", cityId: 293397 },
  });
});

test("route links reject unsafe sites and unrelated or distant places", async () => {
  const { safeWebsite, matchPlace } = await import("./places");
  const { resolveCity } = await import("./cities");
  const city = resolveCity("Paris")!;
  expect(safeWebsite("javascript:alert(1)")).toBeUndefined();
  expect(safeWebsite("https://example.org")).toBe("https://example.org/");
  const place = {
    properties: { name: "Louvre Museum", countrycode: "FR", type: "house" },
    geometry: { coordinates: [2.34, 48.86] as [number, number] },
  };
  expect(matchPlace("Louvre Museum", city, [place])?.name).toBe(
    "Louvre Museum",
  );
  expect(
    matchPlace("Louvre Museum", city, [
      { ...place, geometry: { coordinates: [5, 46] } },
    ]),
  ).toBeNull();
  expect(matchPlace("Eiffel Tower", city, [place])).toBeNull();
});
test("selected meals appear once each day, independently of other meals", () => {
  const b = {
    ...input,
    end: "2027-01-02",
    meals: ["Dinner", "Breakfast"] as ("Dinner" | "Breakfast")[],
  };
  const plan = sample(b);
  expect(plan.itinerary.map((d) => d.activities.map((a) => a.meal))).toEqual([
    ["Breakfast", undefined, "Dinner"],
    ["Breakfast", undefined, "Dinner"],
  ]);
  expect(() =>
    validate(
      { ...input, meals: ["Lunch"] },
      { days: [{ activities: [activity] }] },
    ),
  ).toThrow("Invalid meals");
  expect(() =>
    validate(
      { ...input, meals: [] },
      { days: [{ activities: [{ ...activity, meal: "Lunch" }] }] },
    ),
  ).toThrow("Invalid meals");
});
test("distance ranking checks insertions, preserves fixed slots and avoids missing pins", async () => {
  const { detour, shortestOrder } = await import("./ranking");
  const pin = (x: number) => ({
    name: String(x),
    point: [x / 100, 0] as [number, number],
  });
  const stops = [pin(0), pin(3), pin(1), pin(4)];
  expect(detour([pin(0), pin(4)], pin(2))).toEqual({ meters: 0, before: 1 });
  expect(detour([pin(0), pin(4)], pin(5))).toEqual({ meters: 1112, before: 2 });
  expect(detour([pin(0), null, pin(4)], pin(2))?.meters).toBeGreaterThan(2000);
  expect(detour(stops, null)).toBeNull();
  expect(
    shortestOrder(stops, [false, true, true, false], [1, 2, 2, 1]),
  ).toEqual([0, 2, 1, 3]);
  expect(
    shortestOrder(stops, [false, true, false, false], [1, 2, 2, 1]),
  ).toEqual([0, 1, 2, 3]);
  expect(
    shortestOrder(stops, [false, true, true, false], [1, 2, 1, 1]),
  ).toEqual([0, 1, 2, 3]);
});
test("discovery filters bad, distant and duplicate records, ranks interests and tolerates partial outages", async () => {
  const { retrievePlaces } = await import("./place-retriever");
  const row = (id: number, name: string, value: string, lon = 12.49) => ({
    properties: {
      name,
      osm_id: id,
      osm_type: "N",
      osm_key: value === "museum" ? "tourism" : "leisure",
      osm_value: value,
      countrycode: "IT",
    },
    geometry: { coordinates: [lon, 41.9] },
  });
  const search = async (_: unknown, tags: readonly string[]) => {
    if (tags.includes("amenity:restaurant")) throw Error("offline");
    return [
      null,
      row(1, "A", "museum"),
      row(2, "B", "museum"),
      row(3, "C", "museum"),
      row(4, "D", "park"),
      row(5, "d", "park"),
      row(6, "Too far", "park", 10),
      row(7, "Unsupported", "road"),
    ];
  };
  const results = await retrievePlaces(
    { ...input, preferences: "outdoors" },
    1,
    search,
  );
  expect(results.map((r) => r.name)).toEqual(["D", "A", "B", "C"]);
  await expect(retrievePlaces(input, 1, async () => [])).rejects.toThrow(
    "Insufficient",
  );
  await expect(
    retrievePlaces({ ...input, meals: ["Dinner"] }, 1, search),
  ).rejects.toThrow("Insufficient");
});
test("long trips reserve meals and day revisions exclude other days before ranking", async () => {
  const { retrievePlaces } = await import("./place-retriever");
  const search = async () =>
    Array.from({ length: 150 }, (_, i) => ({
      properties: {
        name: "Venue " + i,
        osm_id: i + 1,
        osm_type: "N",
        osm_key: i < 50 ? "amenity" : i < 100 ? "tourism" : "leisure",
        osm_value: i < 50 ? "restaurant" : i < 100 ? "museum" : "park",
        countrycode: "IT",
      },
      geometry: { coordinates: [12.49 + i / 10000, 41.9] },
    }));
  const trip = {
    ...input,
    preferences: "Museums and parks",
    meals: ["Breakfast", "Lunch", "Dinner"] as (
      "Breakfast" | "Lunch" | "Dinner"
    )[],
  };
  const week = await retrievePlaces(trip, 7, search);
  expect(
    week.filter((a) => a.category === "Food & drinks").length,
  ).toBeGreaterThanOrEqual(21);
  const day = await retrievePlaces(
    { ...input, preferences: '{"avoidRepeating":["Venue 55"]}' },
    1,
    search,
    { exclude: ["Venue 55"], context: "Venue 60" },
  );
  expect(day[0].name).toBe("Venue 60");
  expect(day.some((p) => p.name === "Venue 55")).toBeFalse();
});
test("duplicate model suggestions are replaced from unused mapped places", async () => {
  const pool = await fixture();
  const { plan } = ground(
    input,
    {
      ...reply,
      recommendations: Array(3).fill({ placeId: 1, reason: "Duplicate" }),
    },
    pool,
    false,
  );
  expect(plan.recommendations?.map((a) => a.place?.osm)).toEqual([
    "node/2",
    "node/3",
    "node/4",
  ]);
});
test("an overlapping response gets one bounded retry using the same candidates", async () => {
  let calls = 0,
    searches = 0;
  const mock = async () =>
    Response.json({
      choices: [
        {
          message: {
            content: JSON.stringify(
              ++calls === 1
                ? {
                    ...reply,
                    days: [
                      {
                        activities: [
                          choice,
                          { ...choice, placeId: 2, startHour: 11 },
                        ],
                      },
                    ],
                  }
                : reply,
            ),
          },
        },
      ],
    });
  const plan = await openRouter("test", "test", mock, undefined, async () => {
    searches++;
    return fixture();
  })(input);
  expect(plan.itinerary[0].activities[0].name).toBe("Museum 1");
  expect([calls, searches]).toEqual([2, 1]);
});
test("a discovery outage is distinct from an empty city and never starts generation", async () => {
  const { retrievePlaces } = await import("./place-retriever");
  const store = memory();
  const { access_token } = await store.login();
  let calls = 0;
  const app = api(
    store,
    openRouter(
      "test",
      "test",
      async () => {
        calls++;
        throw Error("unexpected");
      },
      undefined,
      (b, d) =>
        retrievePlaces(b, d, async () => {
          throw Error("down");
        }),
    ),
  );
  const response = await app.request("/trips", {
    method: "POST",
    headers: { Authorization: "Bearer " + access_token },
    body: JSON.stringify(input),
  });
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "Place search unavailable" });
  expect(calls).toBe(0);
  expect(await (await store.session(access_token))!.list()).toHaveLength(0);
});
test("long ranges cross leap days, exclude prior stops and save only after every batch passes", async () => {
  const store = memory();
  const { access_token } = await store.login();
  const calls: string[] = [];
  let fail = false;
  const generator = openRouter(
    "test",
    "test",
    async (_url, init) => {
      const { messages } = JSON.parse(String(init.body));
      const { start, dayCount, candidates } = JSON.parse(messages[1].content);
      calls.push(start);
      if (fail && calls.length === 2) return Response.json({ choices: [] });
      const days = Array.from({ length: dayCount }, (_, i) => ({
        activities: [
          { ...choice, placeId: candidates[i].placeId, costCents: 100 },
        ],
      }));
      const recommendations = candidates
        .slice(dayCount, dayCount + 3)
        .map(({ placeId }: { placeId: number }) => ({
          placeId,
          reason: "Alternative",
        }));
      return Response.json({
        choices: [
          { message: { content: JSON.stringify({ days, recommendations }) } },
        ],
      });
    },
    undefined,
    async (_b, _days, _search, revision) => {
      const [base] = await fixture();
      return Array.from({ length: 60 }, (_, i) => ({
        ...base,
        name: "Stop " + i,
        place: { ...base.place, osm: "node/" + (i + 1) },
      })).filter((c) => !revision?.exclude.includes(c.name));
    },
  );
  const app = api(store, generator);
  const request = (method: string, path: string, start: string, end: string) =>
    app.request("/trips" + path, {
      method,
      headers: { Authorization: "Bearer " + access_token },
      body: JSON.stringify({ ...input, start, end }),
    });
  expect((await request("POST", "", "2028-03-01", "2028-02-29")).status).toBe(
    400,
  );
  const created = await request("POST", "", "2028-02-01", "2028-03-03");
  expect(created.status).toBe(201);
  const trip = (await created.json()) as import("./storage").Trip;
  const days = trip.plan.itinerary;
  expect(days.length).toBe(32);
  expect(days[28].date).toBe("2028-02-29");
  expect(days[31].date).toBe("2028-03-03");
  expect(trip.plan.totalCents).toBe(3200);
  expect(new Set(days.map((d) => d.activities[0].name)).size).toBe(32);
  expect(trip.plan.recommendations?.map((a) => a.name)).toEqual([
    "Stop 32",
    "Stop 33",
    "Stop 34",
  ]);
  expect(calls).toHaveLength(7);
  calls.length = 0;
  fail = true;
  expect(
    (await request("PUT", "/" + trip.id, "2028-12-26", "2029-01-07")).status,
  ).toBe(502);
  expect(calls).toHaveLength(2);
  expect(await (await store.session(access_token))!.get(trip.id)).toEqual(trip);
});
test("Coffee favors cafes over equally close restaurants without selecting meals", async () => {
  const { retrievePlaces } = await import("./place-retriever");
  const venues = await retrievePlaces(
    { ...input, preferences: "Interests: Coffee", meals: [] },
    1,
    async () =>
      ["restaurant", "cafe", "museum", "gallery"].map((kind, i) => ({
        properties: {
          name: "Venue " + i,
          osm_id: i + 1,
          osm_type: "N",
          osm_key: i < 2 ? "amenity" : "tourism",
          osm_value: kind,
          countrycode: "IT",
        },
        geometry: { coordinates: [12.49, 41.9] },
      })),
  );
  expect(venues[0].place.kind).toBe("cafe");
});
test("a closed venue gets one retry and cannot be silently accepted", async () => {
  let attempts = 0;
  const generate = openRouter(
    "test",
    "test",
    async (_, init) => {
      attempts++;
      if (attempts === 2)
        expect(String(init.body)).toContain("Outside published hours");
      return Response.json({
        choices: [{ message: { content: JSON.stringify(reply) } }],
      });
    },
    undefined,
    fixture,
    undefined,
    async () => ["closed"],
  );
  await expect(generate(input)).rejects.toThrow("Outside published hours");
  expect(attempts).toBe(2);
});

import { openingWindows } from "./hours";
test("model windows separate closed days and midday closures", () => {
  expect(
    openingWindows("Mo 09:30-12:00,14:00-18:00; Tu off", "2027-01-04", 2),
  ).toEqual({
    "2027-01-04": "09:30-12:00, 14:00-18:00",
    "2027-01-05": "closed",
  });
  expect(openingWindows("PH off", "2027-01-04", 2)).toBeUndefined();
});

test("request monitoring records route templates and status without private data", async () => {
  const entries: unknown[][] = [];
  const app = api(memory(), sample, "demo", {
    record: (...args) => {
      entries.push(args);
    },
    shutdown: async () => {},
  });
  const login = await app.request("/auth/anonymous", { method: "POST" });
  const { access_token } = (await login.json()) as { access_token: string };
  const id = crypto.randomUUID();
  const response = await app.request("/trips/" + id + "?q=private-note", {
    headers: { Authorization: "Bearer " + access_token },
  });
  expect(response.status).toBe(404);
  expect(entries[1]).toEqual([
    "GET",
    "/trips/:id",
    404,
    expect.any(Number),
    response.headers.get("X-Request-ID"),
  ]);
  for (const privateValue of [id, access_token, "private-note"])
    expect(JSON.stringify(entries)).not.toContain(privateValue);
});
