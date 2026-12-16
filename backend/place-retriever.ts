import { z } from "zod";
import { resolveCity, type City } from "./cities";
import { cachedVenues } from "./place-cache";
import { openFreeMap } from "./openfreemap";
import { get, distance } from "./places";
import type { Brief } from "./planner";

export const source = z.strictObject({
  osm: z.string().regex(/^(node|way|relation)\/[1-9]\d*$/),
  point: z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]),
  kind: z.string().min(1).max(48),
});
export const category = z.enum([
  "Food & drinks",
  "Sightseeing",
  "Fun & games",
  "Outdoors",
  "Arts & nightlife",
  "Shopping",
]);
export type Candidate = {
  name: string;
  category: z.infer<typeof category>;
  place: z.infer<typeof source>;
};
const groups = [
  [
    "Sightseeing",
    /museum|culture|sightseeing|attraction|history|architecture|monument|landmark/i,
    [
      "tourism:museum",
      "tourism:attraction",
      "historic:archaeological_site",
      "man_made:tower",
      "historic:monument",
      "historic:castle",
      "tourism:gallery",
    ],
  ],
  [
    "Outdoors",
    /outdoor|park|beach|nature|adventure|relax/i,
    ["leisure:park", "leisure:garden", "natural:beach", "tourism:viewpoint"],
  ],
  [
    "Food & drinks",
    /food|restaurant|coffee|caf[eé]|dining|breakfast|lunch|dinner/i,
    ["amenity:restaurant", "amenity:cafe"],
  ],
  [
    "Fun & games",
    /fun|game|escape|arcade|bowling|adventure/i,
    [
      "leisure:escape_game",
      "leisure:amusement_arcade",
      "leisure:bowling_alley",
      "tourism:theme_park",
    ],
  ],
  [
    "Arts & nightlife",
    /nightlife|music|bar|show|theatre|cocktail/i,
    [
      "amenity:theatre",
      "amenity:arts_centre",
      "amenity:nightclub",
      "amenity:bar",
      "amenity:music_venue",
    ],
  ],
  [
    "Shopping",
    /shopping|market|boutique/i,
    ["shop:mall", "amenity:marketplace", "shop:department_store"],
  ],
] as const;
const feature = z.object({
  properties: z.object({
    name: z.string().trim().min(1).max(200),
    countrycode: z.string().optional(),
    osm_type: z.enum(["N", "W", "R"]),
    osm_id: z.int().positive(),
    osm_key: z.string(),
    osm_value: z.string(),
  }),
  geometry: z.object({ coordinates: source.shape.point }),
});
export function normalize(
  city: City,
  rows: unknown[],
  source: "photon" | "openfreemap" = "photon",
) {
  const result: Candidate[] = [];
  const ids = new Set<string>(),
    names = new Set<string>();
  for (const row of rows) {
    const parsed = feature.safeParse(row);
    if (!parsed.success) continue;
    const {
      properties: p,
      geometry: { coordinates: point },
    } = parsed.data;
    const group = groups.find(([, , tags]) =>
      tags.some((t) => t === p.osm_key + ":" + p.osm_value),
    );
    if (
      !group ||
      (source === "photon" && p.countrycode !== city.countryCode) ||
      distance([city.longitude, city.latitude], point) > 12000
    )
      continue;
    const osm =
      { N: "node", W: "way", R: "relation" }[p.osm_type] + "/" + p.osm_id;
    const key = p.name
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, "");
    if (!key || ids.has(osm) || names.has(key)) continue;
    ids.add(osm);
    names.add(key);
    result.push({
      name: p.name,
      category: group[0],
      place: { osm, point, kind: p.osm_value },
    });
  }
  return result;
}
// Spread uncached requests across time and cap queueing for concurrent trips.
let nextLookup = 0;
let retryPhotonAt = 0;
async function nearby(city: City, tags: readonly string[]) {
  const query = new URLSearchParams({
    lat: String(city.latitude),
    lon: String(city.longitude),
    radius: "12",
    lang: "en",
    limit: "50",
  });
  for (const tag of tags) query.append("osm_tag", tag);
  return cachedVenues("photon:1:" + query, async () => {
    if (Date.now() < retryPhotonAt) throw Error("Photon cooling down");
    const start = Math.max(Date.now(), nextLookup);
    if (start - Date.now() > 6000) throw Error("Place search busy");
    nextLookup = start + 500;
    await Bun.sleep(Math.max(0, start - Date.now()));
    if (Date.now() < retryPhotonAt) throw Error("Photon cooling down");
    const data = await get<{ features: unknown[] }>(
      "https://photon.komoot.io/reverse?" + query,
    ).catch((error) => {
      retryPhotonAt = Date.now() + 60000;
      throw error;
    });
    if (!Array.isArray(data.features)) throw Error("Invalid search response");
    return data.features.flatMap((row) => {
      const parsed = feature.safeParse(row);
      return parsed.success &&
        parsed.data.properties.countrycode === city.countryCode
        ? [parsed.data]
        : [];
    });
  });
}
export class DiscoveryError extends Error {}
export class ProviderUnavailable extends DiscoveryError {}
export type Revision = { exclude: string[]; context: string };
export async function retrievePlaces(
  b: Brief,
  days: number,
  search = nearby,
  revision?: Revision,
) {
  const city = resolveCity(b.destination, b.cityId);
  if (!city) throw new DiscoveryError("Unknown city");
  const context = [
    revision?.context ?? b.preferences,
    ...(b.answers ?? []).map((a) => a.answer),
    ...(b.meals ?? []),
  ]
    .join(" ")
    .toLowerCase();
  const wantsCafe = /coffee|caf[eé]/.test(context);
  const wanted = groups.filter(([, pattern]) => pattern.test(context));
  const queries = groups.filter(
    (g, i) => i < 3 || wanted.includes(g) || !wanted.length,
  );
  // Photon caps a query at 50 nearest records. Separate landmarks from dense museum results.
  const batches = queries.flatMap(([group, , tags]): string[][] =>
    group === "Sightseeing"
      ? [
          tags.filter(
            (t) =>
              ![
                "tourism:attraction",
                "historic:archaeological_site",
                "man_made:tower",
              ].includes(t),
          ),
          ["tourism:attraction"],
          ["historic:archaeological_site"],
          ...(/tower|eiffel|turm|tour eiffel/i.test(context)
            ? [["man_made:tower"]]
            : []),
        ]
      : [[...tags]],
  );
  const anchor: [number, number] = [city.longitude, city.latitude];
  const enabled = search !== nearby || process.env.PHOTON_DISABLED !== "1";
  const results = enabled
    ? await Promise.allSettled(batches.map((tags) => search(city, tags)))
    : [];
  const rows = results.flatMap((r) =>
    r.status === "fulfilled" ? [r.value] : [],
  );
  const allowed = (p: Candidate) =>
    !revision?.exclude.includes(p.name) &&
    (p.place.kind !== "tower" || context.includes(p.name.toLowerCase()));
  const pool = normalize(city, rows.flat()).filter(allowed);
  const requiredMeals = days * (b.meals?.length ?? 0);
  const foods = pool.filter((p) => p.category === "Food & drinks").length;
  if (
    search === nearby &&
    (rows.length < batches.length ||
      pool.length < days * 4 + 5 ||
      foods < requiredMeals ||
      pool.length - foods < days)
  ) {
    const backup = await openFreeMap(city).catch(() => null);
    if (!backup && !rows.length)
      throw new ProviderUnavailable("Place search unavailable");
    const extra = normalize(city, backup ?? [], "openfreemap").filter(allowed);
    const seen = new Set(pool.map((p) => p.place.osm)),
      names = new Set(pool.map((p) => p.name.toLowerCase()));
    const included = new Map<string, number>();
    extra.sort(
      (a, b) =>
        distance(anchor, a.place.point) - distance(anchor, b.place.point),
    );
    for (const p of extra) {
      if (seen.has(p.place.osm) || names.has(p.name.toLowerCase())) continue;
      const count = included.get(p.place.kind) ?? 0;
      if (count >= 50 && !context.includes(p.name.toLowerCase())) continue;
      included.set(p.place.kind, count + 1);
      pool.push(p);
    }
  } else if (!rows.length)
    throw new ProviderUnavailable("Place search unavailable");
  const chosen: Candidate[] = [];
  const limit = 20 + days * 7;

  const counts = new Map<string, number>();
  // Relative preference, proximity to the current cluster, then category diversity.
  while (pool.length && chosen.length < limit) {
    let best = -Infinity,
      index = 0;
    const foods = counts.get("Food & drinks") ?? 0;
    const left = limit - chosen.length;
    for (const [i, p] of pool.entries()) {
      const isFood = p.category === "Food & drinks";
      if (!isFood && left <= requiredMeals - foods) continue;
      if (isFood && left <= days - (chosen.length - foods)) continue;
      const n = counts.get(p.category) ?? 0;
      const relevant = wanted.some((g) => g[0] === p.category);
      const exact = context.includes(p.name.toLowerCase());
      const kind =
        (wantsCafe && p.place.kind === "cafe") ||
        context.includes(p.place.kind.replaceAll("_", " "));
      const near = chosen.length
        ? Math.min(...chosen.map((c) => distance(c.place.point, p.place.point)))
        : distance(anchor, p.place.point);
      const score =
        (exact ? 100 : 0) +
        (kind ? 12 : 0) +
        (relevant ? 30 : 0) +
        25 / (1 + near / 1000) +
        10 / (1 + n) -
        n * 2;
      if (score > best) {
        best = score;
        index = i;
      }
    }
    if (best === -Infinity) break;
    const [pick] = pool.splice(index, 1);
    chosen.push(pick);
    counts.set(pick.category, (counts.get(pick.category) ?? 0) + 1);
  }
  const food = chosen.filter((c) => c.category === "Food & drinks").length;
  if (
    chosen.length < days * (1 + (b.meals?.length ?? 0)) + (revision ? 0 : 3) ||
    food < days * (b.meals?.length ?? 0) ||
    chosen.length - food < days
  )
    throw new DiscoveryError("Insufficient mapped venues");
  return chosen;
}
