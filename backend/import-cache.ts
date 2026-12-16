import { Database } from "bun:sqlite";
import { decode, encode, readVenues, writeVenues } from "./place-cache";
import { isDeepStrictEqual } from "node:util";
const db = new Database(process.argv[2] ?? "trippy-places.sqlite", {
  readonly: true,
});
const rows = db
  .query<{ key: string; updated: number; payload: string }, [number]>(
    "select * from venues where updated>? order by updated desc limit 512",
  )
  .all(Date.now() - 30 * 86400000);
let checked = 0,
  raw = 0,
  packed = 0;
for (const row of rows) {
  if (!/^(photon|openfreemap):1:/.test(row.key)) continue;
  const value = JSON.parse(row.payload);
  if (!Array.isArray(value) || !value.length) continue;
  const payload = encode(value);
  await writeVenues(row.key, { updated: row.updated, payload });
  const saved = await readVenues(row.key);
  if (
    !saved ||
    saved.updated < row.updated ||
    (saved.updated === row.updated &&
      !isDeepStrictEqual(value, decode(saved.payload)))
  )
    throw Error("Verification failed");
  checked++;
  raw += Buffer.byteLength(row.payload);
  packed += payload.length;
}
console.log({ checked, raw, packed });
db.close();
