import { test, expect } from "bun:test";
import { budgetedRequest, operations } from "./operations";
import { placeCache } from "./place-cache";

test.if(process.env.TEST_LOCAL_SUPABASE === "1")(
  "Local Supabase cache restart, access control and concurrent AI admissions",
  async () => {
    const status = Bun.spawnSync(["supabase", "status", "-o", "json"]);
    const { API_URL, SECRET_KEY, PUBLISHABLE_KEY } = JSON.parse(
      status.stdout.toString(),
    );
    if (!SECRET_KEY || new URL(API_URL).hostname !== "127.0.0.1")
      throw Error("Local only");
    const old = [process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY];
    process.env.SUPABASE_URL = API_URL;
    process.env.SUPABASE_SECRET_KEY = SECRET_KEY;
    const key = "test:" + crypto.randomUUID();
    const sql = (query: string) => {
      const r = Bun.spawnSync(["supabase", "db", "query", query]);
      if (!r.success) throw Error("Local SQL failed");
    };
    try {
      const first = placeCache();
      await Promise.all(
        Array.from({ length: 5 }, () =>
          first.load(key, async () => ["Museum"]),
        ),
      );
      expect(first.stats.coalesced).toBe(4);
      const second = placeCache();
      const down = async () => {
        throw Error("offline");
      };
      expect(await second.load(key, down)).toEqual(["Museum"]);
      expect(await second.load(key, down)).toEqual(["Museum"]);
      expect(second.stats.persistent).toBe(1);
      expect(second.stats.memory).toBe(1);
      for (const path of ["place_cache", "ai_spend", "rpc/reserve_ai"]) {
        const r = await fetch(API_URL + "/rest/v1/" + path, {
          method: path.includes("rpc") ? "POST" : "GET",
          headers: { apikey: PUBLISHABLE_KEY },
        });
        expect([401, 403]).toContain(r.status);
      }
      // Only run against an otherwise unused local ledger.
      sql(
        "insert into public.ai_spend(day,usd) values((now() at time zone 'UTC')::date,9.88)",
      );
      try {
        let calls = 0;
        const mock = Object.assign(
          async () => {
            calls++;
            return Response.json({ usage: { cost: 0.001 } });
          },
          { preconnect: fetch.preconnect },
        );
        const run = () =>
          budgetedRequest(
            "https://example.invalid",
            {
              body: JSON.stringify({
                model: "z-ai/glm-5.3-flash",
                max_tokens: 4000,
                provider: {},
              }),
            },
            mock,
          );
        const results = await Promise.allSettled(
          Array.from({ length: 8 }, run),
        );
        expect(calls).toBe(1);
        expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
        const rows = await operations<{ usd: number }[]>(
          "ai_spend?select=usd&order=day.desc&limit=1",
        );
        expect(rows[0].usd).toBe(9.881);
        await expect(run()).rejects.toThrow("Daily AI limit reached");
      } finally {
        sql(
          "delete from public.ai_spend where day=(now() at time zone 'UTC')::date",
        );
      }
    } finally {
      process.env.SUPABASE_URL = old[0];
      process.env.SUPABASE_SECRET_KEY = old[1];
      sql("delete from public.place_cache where key='" + key + "'");
    }
  },
  30000,
);
