import { generationSlots, rollingLimit } from "./limits";
import { routePath } from "hono/route";
import type { requestMonitor } from "./monitor";
import { BudgetError, aiSubject } from "./operations";
import { cors } from "hono/cors";
import { calendarEvents } from "./calendar";
import { availability } from "./hours";
import { alternatives, zone, rebalance, preserve } from "./visits";
import {
  ProviderUnavailable,
  DiscoveryError,
  type Revision,
} from "./place-retriever";
import { detour } from "./ranking";
import { route, rates, locate, cachedWalkingPath } from "./places";
import { resolveCity, searchCities } from "./cities";
import { z } from "zod";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { brief, sample, validate } from "./planner";
import type { Store } from "./storage";
type Session = NonNullable<Awaited<ReturnType<Store["session"]>>>;
export function api(
  store: Store,
  generate:
    | typeof sample
    | ((
        b: Parameters<typeof sample>[0],
        operation?: string,
        revision?: Revision,
        cancel?: AbortSignal,
      ) => Promise<ReturnType<typeof sample>>),
  mode = generate === sample ? "demo" : "live",
  telemetry?: ReturnType<typeof requestMonitor>,
) {
  // Only the latest preview for a given owned trip/day may be saved.
  // Keep hashes, not a second copy of the user's itinerary.
  const previews = new Map<string, { digest: string; expires: number }>();
  function digest(trip: unknown, activities: unknown) {
    return new Bun.CryptoHasher("sha256")
      .update(JSON.stringify([trip, activities]))
      .digest("hex");
  }
  const app = new Hono<{ Variables: { session: Session } }>();
  if (process.env.FRONTEND_ORIGIN)
    app.use(
      "*",
      cors({
        origin: new URL(process.env.FRONTEND_ORIGIN).origin,
        allowHeaders: ["Authorization", "Content-Type"],
        allowMethods: ["GET", "POST", "DELETE", "PUT", "PATCH", "OPTIONS"],
        maxAge: 600,
        exposeHeaders: ["X-Request-ID"],
      }),
    );
  if (telemetry)
    app.use("*", async (c, next) => {
      const start = performance.now(),
        id = crypto.randomUUID();
      c.header("X-Request-ID", id);
      await next();
      try {
        telemetry.record(
          c.req.method,
          routePath(c, -1),
          c.res.status,
          performance.now() - start,
          id,
        );
      } catch {
        console.warn("Request monitoring unavailable");
      }
    });
  app.onError((_, c) =>
    c.json({ error: "Storage or authentication service unavailable" }, 503),
  );
  const requests = rollingLimit(60, 60000);
  const registrations = rollingLimit(5, 3600000);
  const withSlot = generationSlots();
  if (mode === "live")
    app.use("*", async (c, next) => {
      if (c.req.path === "/health") return next();
      const ip = process.env.RENDER ? c.req.header("X-Trippy-Guest") : "local";
      if (!ip || (process.env.RENDER && !/^[a-f0-9]{64}$/.test(ip)))
        return c.json({ error: "Missing client identity" }, 403);
      const wait =
        requests(ip) ||
        (c.req.method === "POST" && c.req.path === "/auth/anonymous"
          ? registrations(ip)
          : 0);
      if (wait) {
        c.header("Retry-After", String(wait));
        return c.json({ error: "Too many requests" }, 429);
      }
      await next();
    });
  app.use("*", bodyLimit({ maxSize: 16384 }));
  app.get("/cities", (c) =>
    c.json(searchCities((c.req.query("q") ?? "").slice(0, 120))),
  );
  app.get("/rates", async (c) => c.json(await rates()));
  app.get("/health", (c) => c.json({ ok: true, mode }));
  app.post("/auth/anonymous", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(await store.login(), 201);
  });
  app.post("/auth/refresh", async (c) => {
    c.header("Cache-Control", "no-store");
    const body = await c.req
      .json<{ refresh_token?: string }>()
      .catch(() => null);
    const session =
      typeof body?.refresh_token === "string" &&
      (await store.refresh?.(body.refresh_token));
    return session
      ? c.json(session)
      : c.json({ error: "Session expired" }, 401);
  });
  app.use("/trips/*", async (c, next) => {
    const token = c.req.header("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
    const session = token && (await store.session(token));
    if (!session) return c.json({ error: "Unauthorized" }, 401);
    const tripId = c.req.param("id");
    if (tripId && !z.uuid().safeParse(tripId).success) return c.notFound();
    c.set("session", session);
    c.header("Cache-Control", "no-store");
    const guest = process.env.RENDER
      ? c.req.header("X-Trippy-Guest")
      : "0".repeat(64);
    const subject = session.googleId
      ? "account:" + session.googleId
      : "guest:" + guest;
    const run = () => aiSubject.run(subject, next);
    const planning =
      (c.req.method === "POST" || c.req.method === "PUT") &&
      !c.req.path.endsWith("/edit");
    if (!planning || mode !== "live") return run();
    if (process.env.AI_DISABLED === "true")
      return c.json({ error: "AI planning paused" }, 503);
    const blocked = await withSlot(subject, run);
    if (blocked) {
      c.header("Retry-After", "5");
      return c.json({ error: blocked }, 429);
    }
  });
  app.get("/trips", async (c) => c.json(await c.get("session").list()));
  app.get("/trips/:id", async (c) => {
    const trip = await c.get("session").get(c.req.param("id"));
    return trip ? c.json(trip) : c.notFound();
  });
  app.get("/trips/:id/calendar", async (c) => {
    const trip = await c.get("session").get(c.req.param("id"));
    return trip ? c.json({ events: calendarEvents(trip) }) : c.notFound();
  });
  app.get("/trips/:id/days/:date/route", async (c) => {
    const trip = await c.get("session").get(c.req.param("id"));
    const day = trip?.plan.itinerary.find(
      (d) => d.date === c.req.param("date"),
    );
    if (!trip || !day) return c.notFound();
    const [dayRoute, extras] = await Promise.all([
      route(trip.brief, day.activities),
      locate(trip.brief, trip.plan.recommendations ?? []),
    ]);
    return c.json({
      ...dayRoute,
      timezone: zone(trip),
      detours: extras.places.map((p) => detour(dayRoute.places, p)),
    });
  });
  app.post("/trips/:id/days/:date/edit", async (c) => {
    const { id, date } = c.req.param();
    const session = c.get("session");
    const trip = await session.get(id);
    const day = trip?.plan.itinerary.find((d) => d.date === date);
    if (!trip || !day) return c.notFound();
    const parsed = z
      .strictObject({
        action: z.enum(["keep", "remove", "up", "down", "options", "replace"]),
        index: z.int().nonnegative(),
        name: z.string(),
        osm: z.string().optional(),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "Invalid edit" }, 400);
    const { action, index: i, name, osm } = parsed.data;
    const stops = day.activities.slice();
    const a = stops[i];
    if (!a || a.name !== name) return c.json({ error: "Stale stop" }, 409);
    if (action !== "keep" && a.locked)
      return c.json({ error: "Unlock this stop first" }, 422);
    try {
      if (action === "keep") stops[i] = { ...a, locked: !a.locked };
      else if (action === "remove") {
        if (
          stops.length === 1 ||
          (a.meal && trip.brief.meals?.includes(a.meal))
        )
          return c.json(
            { error: "Keep one stop and all requested meals" },
            422,
          );
        stops.splice(i, 1);
      } else if (action === "options" || action === "replace") {
        const options = await alternatives(trip, day, i);
        if (action === "options") return c.json(options);
        const choice = options.find((o) => o.place.osm === osm);
        if (!choice)
          return c.json({ error: "Choose a current alternative" }, 409);
        stops[i] = {
          ...a,
          name: choice.name,
          category: choice.category,
          place: choice.place,
          reason: "Selected as a nearby alternative.",
        };
      } else {
        const j = i + (action === "up" ? -1 : 1),
          b = stops[j];
        if (!b || b.locked || a.meal || b.meal)
          return c.json({ error: "Fixed time" }, 422);
        stops[i] = { ...b, startHour: a.startHour, startMinute: a.startMinute };
        stops[j] = { ...a, startHour: b.startHour, startMinute: b.startMinute };
      }
      const activities = action === "keep" ? stops : await rebalance(stops);
      if (action !== "keep") {
        const status = await availability(activities, date);
        if (
          status.some(
            (s, k) =>
              s === "closed" &&
              !day.activities.some(
                (a) =>
                  a.name === activities[k].name &&
                  a.startHour === activities[k].startHour &&
                  a.startMinute === activities[k].startMinute,
              ),
          )
        )
          return c.json({ error: "Outside published hours" }, 422);
      }
      const plan = validate(trip.brief, {
        recommendations: trip.plan.recommendations,
        days: trip.plan.itinerary.map((d) => ({
          activities: d === day ? activities : d.activities,
        })),
      });
      const latest = await session.get(id);
      if (digest(latest, null) !== digest(trip, null))
        return c.json({ error: "Stale trip" }, 409);
      const result = await session.save({ brief: trip.brief, plan }, id);
      return result ? c.json(result) : c.notFound();
    } catch {
      return c.json({ error: "Cannot fit change" }, 422);
    }
  });
  app.delete("/trips/:id", async (c) =>
    (await c.get("session").remove(c.req.param("id")))
      ? c.body(null, 204)
      : c.notFound(),
  );
  app.on(["POST", "PATCH"], "/trips/:id/days/:date", async (c) => {
    const { id, date } = c.req.param();
    if (
      !z.uuid().safeParse(id).success ||
      !z.iso.date().safeParse(date).success
    )
      return c.notFound();
    const session = c.get("session");
    const trip = await session.get(id);
    const day = trip?.plan.itinerary.find((d) => d.date === date);
    if (!trip || !day) return c.notFound();
    const previewKey = id + "/" + date;
    const body = await c.req.json().catch(() => null);
    if (c.req.method === "POST") {
      const parsed = z
        .strictObject({
          instruction: z.string().trim().min(1).max(400),
          selected: z
            .array(
              z.strictObject({
                index: z.int().min(0).max(7),
                name: z.string().max(200),
              }),
            )
            .min(1)
            .max(8)
            .optional(),
        })
        .safeParse(body);
      if (!parsed.success)
        return c.json({ error: "Enter a change for this day" }, 400);
      const selected = parsed.data.selected;
      const indices = new Set(selected?.map((s) => s.index));
      if (
        selected &&
        (indices.size !== selected.length ||
          selected.some(
            (s) =>
              day.activities[s.index]?.name !== s.name ||
              day.activities[s.index].locked,
          ))
      )
        return c.json({ error: "Invalid selection" }, 409);
      const other = trip.plan.itinerary
        .filter((d) => d.date !== date)
        .flatMap((d) => d.activities);
      const budgetCents =
        trip.brief.budgetCents === undefined
          ? undefined
          : trip.brief.budgetCents -
            other.reduce((sum, a) => sum + a.costCents, 0);
      try {
        const plan = await generate(
          {
            ...trip.brief,
            start: date,
            end: date,
            budgetCents,
            preferences: JSON.stringify({
              preferences: trip.brief.preferences,
              currentDay: day.activities.map(
                ({
                  name,
                  startHour,
                  startMinute,
                  durationHours,
                  meal,
                  locked,
                }) => ({
                  name,
                  startHour,
                  startMinute,
                  durationHours,
                  meal,
                  locked,
                }),
              ),
              avoidRepeating: other.map((a) => a.name),
              replaceStops: selected?.map((s) => s.name),
              replacementInstructions: selected
                ? "Choose new venues for each selected stop in chronological order. Return at least " +
                  selected.filter((s) => !day.activities[s.index].meal).length +
                  " non-meal visits, plus all requested meals. The first non-meal visits will replace the selected non-meal slots in order. Match their times, duration and nearby unselected stops."
                : undefined,
              requestedChange: parsed.data.instruction,
            }),
          },
          "replan_day",
          {
            exclude: (selected ? [...other, ...day.activities] : other).map(
              (a) => a.name,
            ),
            context: [
              trip.brief.preferences,
              parsed.data.instruction,
              ...day.activities.map((a) => a.name),
            ].join(" "),
          },
        );
        if (selected) {
          const pool = plan.itinerary[0].activities.filter(
            (a) =>
              a.place &&
              ![...day.activities, ...other].some(
                (old) => old.name === a.name || old.place?.osm === a.place?.osm,
              ),
          );
          const stops = day.activities.slice();
          for (const i of [...indices].sort((a, b) => a - b)) {
            const old = stops[i];
            const j = pool.findIndex(
              (a) => (a.meal ?? null) === (old.meal ?? null),
            );
            if (j < 0) return c.json({ error: "No suitable replacement" }, 422);
            const [replacement] = pool.splice(j, 1);
            stops[i] = {
              ...replacement,
              startHour: old.startHour,
              startMinute: old.startMinute,
              durationHours: old.durationHours,
            };
          }
          try {
            plan.itinerary[0].activities = await rebalance(stops);
          } catch {
            return c.json({ error: "Cannot fit change" }, 422);
          }
        } else if (day.activities.some((a) => a.locked)) {
          plan.itinerary[0].activities = await preserve(
            day,
            plan.itinerary[0].activities,
          );
        }
        if (selected || day.activities.some((a) => a.locked)) {
          if (
            (await availability(plan.itinerary[0].activities, date)).includes(
              "closed",
            )
          )
            return c.json({ error: "Outside published hours" }, 422);
        }
        validate(trip.brief, {
          recommendations: trip.plan.recommendations,
          days: trip.plan.itinerary.map((d) => ({
            activities: d === day ? plan.itinerary[0].activities : d.activities,
          })),
        });
        previews.delete(previewKey);
        if (previews.size >= 512)
          previews.delete(previews.keys().next().value!);
        previews.set(previewKey, {
          digest: digest(trip, plan.itinerary[0].activities),
          expires: Date.now() + 30 * 60_000,
        });
        return c.json({
          ...plan.itinerary[0],
          previewPath: await cachedWalkingPath(plan.itinerary[0].activities),
        });
      } catch (e) {
        if (
          e instanceof Error &&
          e.message.startsWith("Outside published hours")
        )
          return c.json({ error: "Outside published hours" }, 422);
        if (e instanceof BudgetError && e.message === "AI rate limited") {
          c.header("Retry-After", "60");
          return c.json({ error: e.message }, 429);
        }
        if (e instanceof BudgetError)
          return c.json(
            { error: e.message },
            e.message.endsWith("AI limit reached") ? 429 : 503,
          );
        if (e instanceof ProviderUnavailable)
          return c.json({ error: "Place search unavailable" }, 503);
        if (e instanceof DiscoveryError)
          return c.json({ error: "Insufficient mapped venues" }, 424);
        return c.json({ error: "Could not replan this day" }, 502);
      }
    }
    const replacement = z
      .strictObject({ activities: z.array(z.unknown()).min(1).max(8) })
      .safeParse(body);
    if (!replacement.success)
      return c.json({ error: "Invalid activities" }, 400);
    let plan;
    try {
      plan = validate(trip.brief, {
        recommendations: trip.plan.recommendations,
        days: trip.plan.itinerary.map((d) => ({
          activities:
            d.date === date ? replacement.data.activities : d.activities,
        })),
      });
    } catch {
      return c.json({ error: "Invalid schedule or budget" }, 400);
    }
    const issued = previews.get(previewKey);
    if (
      !issued ||
      issued.expires <= Date.now() ||
      issued.digest !== digest(trip, replacement.data.activities)
    )
      return c.json(
        { error: "Preview changed or expired. Preview the day again." },
        409,
      );
    previews.delete(previewKey);
    const updated = await session.save({ brief: trip.brief, plan }, id);
    return updated ? c.json(updated) : c.notFound();
  });
  app.on(["POST", "PUT"], ["/trips", "/trips/:id"], async (c) => {
    const id = c.req.param("id");
    if (Boolean(id) !== (c.req.method === "PUT")) return c.notFound();
    const parsed = brief.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: parsed.error.issues }, 400);
    const city = resolveCity(parsed.data.destination, parsed.data.cityId);
    if (!city) return c.json({ error: "Choose a valid city" }, 400);
    parsed.data.destination = city.name;
    parsed.data.cityId = city.id;
    parsed.data.cityLabel = [city.name, city.region, city.country]
      .filter(Boolean)
      .join(", ");
    const session = c.get("session");
    if (id) {
      const existing = await session.get(id);
      if (!existing) return c.notFound();
      if (
        existing.plan.itinerary.some((d) => d.activities.some((a) => a.locked))
      )
        return c.json(
          { error: "Unlock kept stops before replacing a trip" },
          422,
        );
    }
    let plan;
    try {
      plan = await generate(
        parsed.data,
        id ? "update_trip" : "create_trip",
        undefined,
        c.req.raw.signal,
      );
      c.req.raw.signal.throwIfAborted();
    } catch (e) {
      if (e instanceof Error && e.message.startsWith("Outside published hours"))
        return c.json({ error: "Outside published hours" }, 422);
      if (e instanceof BudgetError && e.message === "AI rate limited") {
        c.header("Retry-After", "60");
        return c.json({ error: e.message }, 429);
      }
      if (e instanceof BudgetError)
        return c.json(
          { error: e.message },
          e.message.endsWith("AI limit reached") ? 429 : 503,
        );
      if (e instanceof ProviderUnavailable)
        return c.json({ error: "Place search unavailable" }, 503);
      if (e instanceof DiscoveryError)
        return c.json({ error: "Insufficient mapped venues" }, 424);
      return c.json(
        { error: "Could not generate a valid itinerary. No changes saved." },
        502,
      );
    }
    const trip = await session.save({ brief: parsed.data, plan }, id);
    return trip ? c.json(trip, id ? 200 : 201) : c.notFound();
  });
  return app;
}
