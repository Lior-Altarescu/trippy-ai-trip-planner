import { resolveCity, type City } from "./cities";
import type { Brief } from "./planner";
type Point = [number, number];
export type Place = { name: string; point: Point; website?: string };
export type Leg = { minutes: number; meters: number; estimated?: boolean };
export type Route = {
  hours?: ("open"|"closed"|"unknown")[];
  timezone?: string;
  places: (Place | null)[];
  detours?: ({ meters: number; before: number } | null)[];
  legs: (Leg | null)[];
  path: Point[];
  center: Point;
};

const cache = new Map<string, { expires: number; value: Promise<unknown> }>();
export function cached<T>(
  key: string,
  fn: () => Promise<T>,
  ttl = 3600000,
): Promise<T> {
  const prev = cache.get(key);
  if (prev && prev.expires > Date.now()) return prev.value as Promise<T>;
  if (cache.size >= 512) cache.delete(cache.keys().next().value!);
  const value = fn().catch((e) => {
    if (cache.get(key)?.value === value) cache.delete(key);
    throw e;
  });
  cache.set(key, { expires: Date.now() + ttl, value });
  return value;
}
export async function get<T>(url: string): Promise<T> {
  const r = await fetch(url, {
    headers: { "User-Agent": "TrippyTravelPlanner/1.0" },
    signal: AbortSignal.timeout(6500),
  });
  if (!r.ok) throw Error("Provider unavailable");
  return (await r.json()) as T;
}
export function rates() {
  return cached("fx", async () => {
    const data = await get<{ quote: string; rate: number; date: string }[]>(
      "https://api.frankfurter.dev/v2/rates?base=USD",
    );
    return Object.fromEntries(
      data
        .filter((r) => r.rate > 0 && /^[A-Z]{3}$/.test(r.quote))
        .map((r) => [r.quote, { rate: r.rate, date: r.date }]),
    );
  });
}
export function distance([x, y]: Point, [a, b]: Point) {
  return (
    Math.hypot((x - a) * Math.cos(((y + b) * Math.PI) / 360), y - b) * 111195
  );
}
const simple = (s: string) =>
  s
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]/gu, "");
export function safeWebsite(value: unknown) {
  if (typeof value !== "string") return;
  try {
    const u = new URL(value);
    if (["https:", "http:"].includes(u.protocol) && !u.username && !u.password)
      return u.href;
  } catch {}
}
// One lookup for the whole day. A name alone cannot disambiguate venues.
let wikiRetryAt = 0;
async function wikiPlaces(names: string[]): Promise<Map<string, Place>> {
  if (!names.length || Date.now() < wikiRetryAt) return new Map();
  const titles = names.join("|");
  return cached("sites:" + titles, async () => {
    const params = new URLSearchParams({
      format: "json",
      action: "wbgetentities",
      sites: "enwiki",
      titles,
      props: "claims|sitelinks",
      sitefilter: "enwiki",
    });
    type Claim = { mainsnak: { datavalue?: { value: unknown } } };
    type Entity = {
      claims?: Record<string, Claim[]>;
      sitelinks?: { enwiki?: { title: string } };
    };
    const sites = new Map<string, Place>();
    const { entities } = await get<{ entities: Record<string, Entity> }>(
      "https://www.wikidata.org/w/api.php?" + params,
    );
    for (const { claims, sitelinks } of Object.values(entities)) {
      const geo = claims?.P625?.[0]?.mainsnak.datavalue?.value as
        { longitude: number; latitude: number } | undefined;
      const url = safeWebsite(claims?.P856?.[0]?.mainsnak.datavalue?.value);
      const title = sitelinks?.enwiki?.title;
      if (
        title &&
        geo &&
        Number.isFinite(geo.longitude) &&
        Number.isFinite(geo.latitude)
      )
        sites.set(simple(title), {
          name: title,
          point: [geo.longitude, geo.latitude],
          website: url,
        });
    }
    return sites;
  }).catch(() => {
    wikiRetryAt = Date.now() + 60000;
    return new Map<string, Place>();
  });
}
type Feature = {
  properties: { name: string; countrycode: string; type: string };
  geometry: { coordinates: Point };
};
export function matchPlace(name: string, city: City, features: Feature[]) {
  const key = simple(name);
  const matches = features
    .filter(
      (f) =>
        f.properties.name &&
        simple(f.properties.name) !== simple(city.name) &&
        f.properties.countrycode === city.countryCode &&
        !["city", "state", "country"].includes(f.properties.type) &&
        (f.properties.type !== "street" || simple(f.properties.name) === key),
    )
    .map((f) => ({
      name: f.properties.name,
      point: f.geometry.coordinates,
      meters: distance([city.longitude, city.latitude], f.geometry.coordinates),
    }))
    .filter(
      (p) =>
        p.meters < 45000 &&
        (simple(p.name) === key ||
          (simple(p.name).length >= 5 && key.includes(simple(p.name)))),
    )
    .sort(
      (a, b) =>
        Number(simple(b.name) === key) - Number(simple(a.name) === key) ||
        a.meters - b.meters,
    );
  const p = matches[0];
  return p ? { name: p.name, point: p.point } : null;
}
function lookup(city: City, name: string) {
  return cached("place:" + city.id + ":" + name, async () => {
    const params = new URLSearchParams({
      q: name,
      limit: "6",
      lang: "en",
      lat: String(city.latitude),
      lon: String(city.longitude),
      zoom: "12",
    });
    const { features } = await get<{ features: Feature[] }>(
      "https://photon.komoot.io/api/?" + params,
    );
    return matchPlace(name, city, features);
  });
}
let nextRequest = 0;
const coordinates = (points: Point[]) => points.map((p) => p.join(",")).join(";");
export async function cachedWalkingPath(stops: Stop[]) {
  if (stops.length < 2 || stops.some((stop) => !stop.place)) return;
  const key = "walk:" + coordinates(stops.map((stop) => stop.place!.point));
  const entry = cache.get(key);
  if (!entry || entry.expires <= Date.now()) return;
  const walk = await (entry.value as ReturnType<typeof walking>).catch(() => null);
  return walk?.geometry?.coordinates;
}
async function walking(points: Point[]) {
  const coords = coordinates(points);
  return cached("walk:" + coords, async () => {
    const start = Math.max(nextRequest, Date.now());
    if (start - Date.now() > 6500) throw Error("Walking router busy");
    nextRequest = start + 1100;
    await Bun.sleep(Math.max(0, start - Date.now()));
    type Result = {
      routes: {
        legs: { duration: number; distance: number }[];
        geometry: { coordinates: Point[] };
      }[];
      waypoints: { distance: number }[];
    };
    const data = await get<Result>(
      "https://routing.openstreetmap.de/routed-foot/route/v1/driving/" +
        coords +
        "?overview=full&geometries=geojson",
    );
    if (data.waypoints.some((w) => w.distance > 300))
      throw Error("Route too far from stops");
    return data.routes[0];
  });
}
function measured(leg: { duration: number; distance: number }) {
  return {
    minutes: Math.ceil(leg.duration / 60),
    meters: Math.round(leg.distance),
  };
}
export async function walkingLegs(points: Point[]): Promise<Leg[]> {
  if (points.length < 2) return [];
  const walk = await walking(points).catch(() => null);
  return points.slice(1).map((point, i) => {
    const leg = walk?.legs[i];
    if (
      leg &&
      Number.isFinite(leg.duration) &&
      Number.isFinite(leg.distance) &&
      leg.duration >= 0 &&
      leg.distance >= 0
    )
      return measured(leg);
    // Routing outage: allow for indirect streets and a 4.5 km/h walking pace.
    const meters = Math.ceil(distance(points[i], point) * 1.35);
    return { minutes: Math.ceil(meters / 75), meters, estimated: true };
  });
}
type Stop = { name: string; place?: { point: Point }; walkFromPrevious?: Leg };
export async function locate(b: Brief, stops: Stop[]) {
  const names = stops.map((s) => s.name);
  const city = resolveCity(b.destination, b.cityId);
  if (!city) throw Error("Unknown city");
  // Older itineraries sometimes saved a full activity description as the name.
  const venues = names.map(
    (name) =>
      name
        .replace(/^.+?\s(?:at|along)\s+(?:the\s+)?/i, "")
        .replace(/\s+area food stalls$/i, "")
        .trim() || name,
  );
  const [matches, wiki] = await Promise.all([
    Promise.all(
      venues.map((n, i) =>
        stops[i].place
          ? { name: names[i], point: stops[i].place!.point }
          : lookup(city, n)
              .catch(() => null)
              .then((place) =>
                place || n === names[i]
                  ? place
                  : lookup(city, names[i]).catch(() => null),
              ),
      ),
    ),
    wikiPlaces(venues),
  ]);
  const places = matches.map((place, i) =>
    mergePlace(city, place, wiki.get(simple(venues[i]))),
  );
  return { city, places };
}
export async function route(b: Brief, stops: Stop[]): Promise<Route> {
  const { city, places } = await locate(b, stops);
  const legs: (Leg | null)[] = stops
    .slice(1)
    .map((s) => s.walkFromPrevious ?? null);
  let path: Point[] = [];
  const points = places.flatMap((p) => (p ? [p.point] : []));
  if (points.length > 1) {
    const walk = await walking(points).catch(() => null);
    if (walk) {
      if (points.length === stops.length) path = walk.geometry.coordinates;
      let j = 0;
      places.forEach((p, i) => {
        if (!p) return;
        const leg = walk.legs[j++];
        if (leg && places[i + 1]) legs[i] ??= measured(leg);
      });
    }
  }
  return { center: [city.longitude, city.latitude], places, legs, path };
}

export function mergePlace(
  city: City,
  place: Place | null,
  extra?: Place,
): Place | null {
  if (!extra) return place;
  if (!place)
    return distance([city.longitude, city.latitude], extra.point) < 20000
      ? extra
      : null;
  return distance(place.point, extra.point) < 500
    ? { ...place, website: extra.website }
    : place;
}
