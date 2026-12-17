import { test, expect } from "bun:test";
import { rollingLimit, generationSlots } from "./limits";
import { api } from "./app";
import { memory } from "./storage";
import { sample } from "./planner";
import { budgetedRequest, aiSubject } from "./operations";

test("rolling limits separate networks and expire individual requests", () => {
  const check = rollingLimit(2, 60000);
  expect(check("a", 0)).toBe(0);
  expect(check("a", 30000)).toBe(0);
  expect(check("a", 31000)).toBe(29);
  expect(check("b", 31000)).toBe(0);
  expect(check("a", 60000)).toBe(0);
  expect(check("a", 60000)).toBe(30);
});

test("anonymous signups and general traffic have independent limits, health stays up", async () => {
  const app = api(memory(), sample, "live");
  const login = () => app.request("/auth/anonymous", { method: "POST" });
  for (let i = 0; i < 5; i++) expect((await login()).status).toBe(201);
  const denied = await login();
  expect(denied.status).toBe(429);
  expect(Number(denied.headers.get("retry-after"))).toBeGreaterThan(3500);
  for (let i = 0; i < 54; i++)
    expect((await app.request("/cities?q=Rome")).status).toBe(200);
  expect((await app.request("/cities")).status).toBe(429);
  expect((await app.request("/health")).status).toBe(200);
});

test("one generation per identity, five overall, slots released after failure", async () => {
  const run = generationSlots();
  const gate = Promise.withResolvers<void>();
  const pending = Array.from({ length: 5 }, (_, i) =>
    run(String(i), () => gate.promise),
  );
  expect(await run("0", async () => {})).toBe("Planning already in progress");
  expect(await run("5", async () => {})).toBe("Planner busy");
  gate.resolve();
  await Promise.all(pending);
  await expect(
    run("5", async () => {
      throw Error("offline");
    }),
  ).rejects.toThrow("offline");
  expect(await run("5", async () => {})).toBeUndefined();
});

test("kill switch blocks generation but permits trip reads", async () => {
  const db = memory(),
    app = api(db, sample, "live");
  const headers = {
    Authorization: "Bearer " + (await db.login()).access_token,
  };
  const old = process.env.AI_DISABLED;
  try {
    process.env.AI_DISABLED = "true";
    expect(
      (await app.request("/trips", { headers, method: "POST" })).status,
    ).toBe(503);
    expect((await app.request("/trips", { headers })).status).toBe(200);
  } finally {
    if (old === undefined) delete process.env.AI_DISABLED;
    else process.env.AI_DISABLED = old;
  }
});

test("sixth model call stops before a daily reservation or provider dispatch", async () => {
  const original = globalThis.fetch;
  const oldUrl = process.env.SUPABASE_URL,
    oldKey = process.env.SUPABASE_SECRET_KEY;
  process.env.SUPABASE_URL = "https://example.invalid";
  process.env.SUPABASE_SECRET_KEY = "test";
  let reserved = 0,
    sent = 0;
  const subject = "guest:" + crypto.randomUUID();
  try {
    globalThis.fetch = Object.assign(
      async () => {
        reserved++;
        return Response.json(crypto.randomUUID());
      },
      { preconnect: original.preconnect },
    );
    const send = Object.assign(
      async () => {
        sent++;
        return Response.json({});
      },
      { preconnect: original.preconnect },
    );
    const run = () =>
      aiSubject.run(subject, () =>
        budgetedRequest(
          "https://example.invalid",
          {
            body: JSON.stringify({
              model: "z-ai/glm-5.3-flash",
              max_tokens: 500,
              provider: {},
            }),
          },
          send,
        ),
      );
    for (let i = 0; i < 5; i++) await run();
    await expect(run()).rejects.toThrow("AI rate limited");
    expect([reserved, sent]).toEqual([5, 5]);
  } finally {
    globalThis.fetch = original;
    if (oldUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = oldUrl;
    if (oldKey === undefined) delete process.env.SUPABASE_SECRET_KEY;
    else process.env.SUPABASE_SECRET_KEY = oldKey;
  }
});
