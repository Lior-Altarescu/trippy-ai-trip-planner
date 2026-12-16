import { supabase } from "./storage";

export function localStore() {
  const status = Bun.spawnSync(["supabase", "status", "-o", "json"]);
  if (!status.success) throw Error("Start local Supabase with pnpm db:start");
  const { API_URL, PUBLISHABLE_KEY } = JSON.parse(status.stdout.toString());
  if (!PUBLISHABLE_KEY || new URL(API_URL).hostname !== "127.0.0.1")
    throw Error("Expected a local Supabase URL and publishable key");
  return supabase(API_URL, PUBLISHABLE_KEY);
}
