import { createClient } from "@supabase/supabase-js";
import type { Brief, validate } from "./planner";
type Payload = { brief: Brief; plan: ReturnType<typeof validate> };
export type Trip = Payload & { id: string; created_at: string };
export interface Store {
  refresh?(
    refresh_token: string,
  ): Promise<{ access_token: string; refresh_token: string } | null>;
  login(): Promise<{ access_token: string; refresh_token?: string }>;
  session(token: string): Promise<null | {
    googleId?: string;
    list(): Promise<Trip[]>;
    get(id: string): Promise<Trip | null>;
    save(data: Payload, id?: string): Promise<Trip | null>;
    remove(id: string): Promise<boolean>;
  }>;
}
export function supabase(url: string, key: string): Store {
  const client = (token?: string) =>
    createClient(url, key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: { headers: token ? { Authorization: "Bearer " + token } : {} },
    });
  const fields = "id,created_at,brief,plan";
  return {
    async login() {
      const { data, error } = await client().auth.signInAnonymously();
      if (error || !data.session) throw Error("Signup failed");
      const { access_token, refresh_token } = data.session;
      return { access_token, refresh_token };
    },
    async refresh(refresh_token) {
      const { data, error } = await client().auth.refreshSession({
        refresh_token,
      });
      if (error || !data.session) return null;
      return {
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
      };
    },
    async session(token) {
      const db = client(token);
      const { data, error } = await db.auth.getUser(token);
      if (error || !data.user) return null;
      const trips = () => db.from("trips");
      return {
        googleId:
          !data.user.is_anonymous &&
          data.user.app_metadata.provider === "google"
            ? data.user.id
            : undefined,
        async list() {
          return (
            await trips()
              .select(fields)
              .order("created_at", { ascending: false })
              .limit(50)
              .throwOnError()
          ).data;
        },
        async get(id) {
          return (
            await trips()
              .select(fields)
              .eq("id", id)
              .maybeSingle()
              .throwOnError()
          ).data;
        },
        async save(payload, id) {
          const query = id
            ? trips().update(payload).eq("id", id)
            : trips().insert(payload);
          return (await query.select(fields).maybeSingle().throwOnError()).data;
        },
        async remove(id) {
          return !!(
            await trips()
              .delete()
              .eq("id", id)
              .select("id")
              .maybeSingle()
              .throwOnError()
          ).data;
        },
      };
    },
  };
}

export function memory(): Store {
  const users = new Map<string, Map<string, Trip>>();
  return {
    async login() {
      const access_token = crypto.randomUUID();
      users.set(access_token, new Map());
      return { access_token };
    },
    async session(token) {
      const trips = users.get(token);
      if (!trips) return null;
      return {
        async list() {
          return [...trips.values()].reverse().slice(0, 50);
        },
        async get(id) {
          return trips.get(id) ?? null;
        },
        async save(payload, id) {
          if (id && !trips.has(id)) return null;
          const trip = {
            id: id ?? crypto.randomUUID(),
            created_at:
              (id && trips.get(id)?.created_at) || new Date().toISOString(),
            ...payload,
          };
          trips.set(trip.id, trip);
          return trip;
        },
        async remove(id) {
          return trips.delete(id);
        },
      };
    },
  };
}
