import { Database } from "bun:sqlite";
import { operations } from "./operations";
const day = 86400000;
type Entry = { updated: number; payload: string };
export const encode = (value: unknown[]) =>
  Buffer.from(Bun.gzipSync(JSON.stringify(value))).toString("base64");
export function decode(payload: string): unknown[] {
  const data = JSON.parse(
    new TextDecoder().decode(Bun.gunzipSync(Buffer.from(payload, "base64"))),
  );
  if (!Array.isArray(data)) throw Error("Invalid venues");
  return data;
}
export async function readVenues(key: string) {
  const query = new URLSearchParams({
    select: "updated,payload",
    key: "eq." + key,
  });
  return (await operations<Entry[]>("place_cache?" + query))[0];
}
export async function writeVenues(key: string, row: Entry) {
  await operations("rpc/store_venues", {
    p_key: key,
    p_updated: row.updated,
    p_payload: row.payload,
  });
}
export function placeCache(path?: string) {
  const db = path ? new Database(path, { create: true }) : undefined;
  db?.run(
    "CREATE TABLE IF NOT EXISTS venues (key TEXT PRIMARY KEY, updated INTEGER NOT NULL, payload TEXT NOT NULL)",
  );
  const pending = new Map<string, Promise<unknown[]>>();
  const memory = new Map<string, Entry>();
  let bytes = 0;
  const stats = {
    memory: 0,
    persistent: 0,
    provider: 0,
    stale: 0,
    coalesced: 0,
    errors: 0,
  };
  function remember(key: string, row: Entry) {
    bytes += row.payload.length - (memory.get(key)?.payload.length ?? 0);
    memory.delete(key);
    memory.set(key, row);
    while (bytes > 8000000 || memory.size > 128) {
      const first = memory.keys().next().value!;
      bytes -= memory.get(first)!.payload.length;
      memory.delete(first);
    }
  }
  async function fill(
    key: string,
    load: () => Promise<unknown[]>,
    now: number,
  ) {
    let previous: unknown[] = [];
    let cached = memory.get(key);
    if (cached && now - cached.updated < day) stats.memory++;
    else
      try {
        const stored = db
          ? db
              .query<Entry, [string]>(
                "select updated,payload from venues where key=?",
              )
              .get(key)
          : await readVenues(key);
        if (stored) {
          cached = db
            ? {
                updated: stored.updated,
                payload: encode(JSON.parse(stored.payload)),
              }
            : stored;
          stats.persistent++;
        }
      } catch {
        stats.errors++;
        console.warn("Place cache read unavailable");
      }
    try {
      if (cached && now - cached.updated < 30 * day) {
        previous = decode(cached.payload);
        remember(key, cached);
        if (previous.length && now - cached.updated < day) return previous;
      }
    } catch {
      stats.errors++;
      console.warn("Invalid cached venues");
    }
    stats.provider++;
    let fresh: unknown[];
    try {
      fresh = await load();
    } catch (e) {
      if (!previous.length) throw e;
      stats.stale++;
      return previous;
    }
    if (!fresh.length) {
      if (previous.length) stats.stale++;
      return previous;
    }
    const row = { updated: now, payload: encode(fresh) };
    remember(key, row);
    try {
      if (db) {
        db.run("INSERT OR REPLACE INTO venues VALUES(?,?,?)", [
          key,
          now,
          JSON.stringify(fresh),
        ]);
        db.run(
          "DELETE FROM venues WHERE updated < ? OR key IN (SELECT key FROM venues ORDER BY updated DESC LIMIT -1 OFFSET 512)",
          [now - 30 * day],
        );
      } else await writeVenues(key, row);
    } catch {
      stats.errors++;
      console.warn("Place cache write unavailable");
    }
    return fresh;
  }
  return {
    stats,
    load(key: string, fn: () => Promise<unknown[]>, now = Date.now()) {
      const active = pending.get(key);
      if (active) {
        stats.coalesced++;
        return active;
      }
      const promise = fill(key, fn, now).finally(() => pending.delete(key));
      pending.set(key, promise);
      return promise;
    },
    close() {
      db?.close();
    },
  };
}
let cache: ReturnType<typeof placeCache> | undefined;
export function cachedVenues(key: string, load: () => Promise<unknown[]>) {
  cache ??= placeCache(
    process.env.PLACE_CACHE_PATH ||
      (!process.env.SUPABASE_SECRET_KEY ? "trippy-places.sqlite" : undefined),
  );
  return cache.load(key, load);
}
export function cacheStats() {
  return cache?.stats;
}
