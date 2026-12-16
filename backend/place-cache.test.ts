import { expect, test } from "bun:test";
import { placeCache } from "./place-cache";
import { osmIdentity } from "./openfreemap";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("cache survives restart, coalesces requests, expires and bounds stale recovery", async () => {
  const dir = mkdtempSync(join(tmpdir(), "trippy-cache-"));
  const path = join(dir, "places.sqlite");
  const day = 86400000;
  let cache = placeCache(path);
  try {
    let calls = 0;
    const load = async () => {
      calls++;
      return ["venue"];
    };
    const down = async () => {
      throw Error("unavailable");
    };
    await Promise.all([
      cache.load("rome", load, 0),
      cache.load("rome", load, 0),
    ]);
    expect(calls).toBe(1);
    cache.close();
    cache = placeCache(path);
    expect(await cache.load("rome", load, day - 1)).toEqual(["venue"]);
    expect(calls).toBe(1);
    await expect(cache.load("paris", down, day)).rejects.toThrow("unavailable");
    expect(await cache.load("rome", down, day)).toEqual(["venue"]);
    expect(await cache.load("rome", async () => [], day * 2)).toEqual([
      "venue",
    ]);
    await expect(cache.load("rome", down, day * 30)).rejects.toThrow(
      "unavailable",
    );
    expect(
      await cache.load("rome", async () => ["new venue"], day * 31),
    ).toEqual(["new venue"]);
  } finally {
    cache.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test("vector tile IDs preserve OSM element type", () => {
  expect(osmIdentity(18348183)).toEqual({ osm_type: "R", osm_id: 1834818 });
  expect(osmIdentity(50133642)).toEqual({ osm_type: "W", osm_id: 5013364 });
  expect(osmIdentity(1231)).toEqual({ osm_type: "N", osm_id: 123 });
  expect(osmIdentity(1230)).toBeUndefined();
  expect(osmIdentity(undefined)).toBeUndefined();
});
