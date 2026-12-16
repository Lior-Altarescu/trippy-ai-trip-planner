import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";
import type { City } from "./cities";
import { cached, get, distance } from "./places";
import { cachedVenues } from "./place-cache";

const zoom = 14,
  n = 2 ** zoom;
type Point = [number, number];
const tags: Record<string, string> = {
  museum: "tourism",
  gallery: "tourism",
  attraction: "tourism",
  viewpoint: "tourism",
  theme_park: "tourism",
  archaeological_site: "historic",
  castle: "historic",
  monument: "historic",
  park: "leisure",
  garden: "leisure",
  escape_game: "leisure",
  amusement_arcade: "leisure",
  bowling_alley: "leisure",
  restaurant: "amenity",
  cafe: "amenity",
  theatre: "amenity",
  arts_centre: "amenity",
  nightclub: "amenity",
  bar: "amenity",
  music_venue: "amenity",
  marketplace: "amenity",
  mall: "shop",
  department_store: "shop",
  beach: "natural",
};
// OpenFreeMap's Planetiler build encodes node, way and relation in the last digit.
export function osmIdentity(id: number | undefined) {
  if (!id || !Number.isSafeInteger(id) || id < 10) return;
  const osm_type = ["", "N", "W", "R"][id % 10];
  if (osm_type) return { osm_type, osm_id: Math.floor(id / 10) };
}
async function tile(template: string, x: number, y: number) {
  const url = template
    .replace("{z}", String(zoom))
    .replace("{x}", String(x))
    .replace("{y}", String(y));
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw Error("Venue tile unavailable");
  return new VectorTile(new PbfReader(new Uint8Array(await res.arrayBuffer())))
    .layers;
}
async function discover(city: City) {
  const { longitude: lon, latitude: lat } = city;
  const x = Math.floor(((lon + 180) * n) / 360),
    y = Math.floor(
      ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) * n) / 2,
    );
  const template = await cached("openfreemap:planet", async () => {
    const meta = await get<{ tiles: string[] }>(
      "https://tiles.openfreemap.org/planet",
    );
    const url = meta.tiles[0];
    if (!url.startsWith("https://tiles.openfreemap.org/planet/"))
      throw Error("Invalid tileset");
    return url;
  });
  const rows: unknown[] = [];
  const beaches = new Map<number, Point>();
  function add(name: unknown, id: number, kind: string, point: Point) {
    const identity = osmIdentity(id);
    if (
      !identity ||
      typeof name !== "string" ||
      !name.trim() ||
      !Object.hasOwn(tags, kind) ||
      distance([lon, lat], point) > 5000
    )
      return;
    rows.push({
      properties: { name, ...identity, osm_key: tags[kind], osm_value: kind },
      geometry: { coordinates: point },
    });
  }
  // Central neighborhood and adjacent tiles. Limit concurrent downloads.
  const offsets = [
    [0, 0],
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [-1, -1],
    [1, 1],
    [-1, 1],
    [1, -1],
    [-2, 0],
    [2, 0],
    [0, -2],
    [0, 2],
  ];
  const deadline = Date.now() + 10000;
  let loaded = 0;
  async function worker() {
    while (offsets.length && Date.now() < deadline) {
      const [dx, dy] = offsets.shift()!;
      const tx = (x + dx + n) % n,
        ty = y + dy;
      const layers = await tile(template, tx, ty).catch(() => null);
      if (!layers) continue;
      loaded++;
      const pois = layers.poi;
      for (let i = 0; i < (pois?.length ?? 0); i++) {
        const f = pois.feature(i),
          p = f.properties;
        const kind = String(p.subclass ?? p.class);
        if (!f.id || !p.name || !Object.hasOwn(tags, kind)) continue;
        const g = f.toGeoJSON(tx, ty, zoom).geometry;
        if (g.type === "Point")
          add(p["name:en"] || p.name, f.id, kind, [
            g.coordinates[0],
            g.coordinates[1],
          ]);
      }
      // Beaches may be unnamed polygons. Resolve names by the exact OSM way ID.
      const land = layers.landcover;
      for (let i = 0; i < (land?.length ?? 0); i++) {
        const f = land.feature(i);
        if (f.properties.subclass !== "beach" || !f.id || f.id % 10 !== 2)
          continue;
        const g = f.toGeoJSON(tx, ty, zoom).geometry;
        if (g.type !== "Polygon" || !g.coordinates[0]?.length) continue;
        const ring = g.coordinates[0];
        const mid = (axis: number) => {
          const a = ring.map((pos) => pos[axis]);
          return (Math.min(...a) + Math.max(...a)) / 2;
        };
        beaches.set(Math.floor(f.id / 10), [mid(0), mid(1)]);
      }
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  if (!loaded) throw Error("OpenFreeMap unavailable");
  if (beaches.size) {
    const ids = [...beaches.keys()].slice(0, 60);
    const data = await get<{
      elements: { id: number; tags?: Record<string, string> }[];
    }>(
      "https://api.openstreetmap.org/api/0.6/ways.json?ways=" + ids.join(","),
    ).catch(() => null);
    for (const { id, tags: t } of data?.elements ?? [])
      if (t?.natural === "beach" && beaches.has(id))
        add(t["name:en"] || t.name, id * 10 + 2, "beach", beaches.get(id)!);
  }
  return rows;
}
export function openFreeMap(city: City) {
  return cachedVenues("openfreemap:1:" + city.id, () => discover(city));
}
