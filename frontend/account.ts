import { monitoredFetch } from "./telemetry";
import { apiBase } from "./client";
const key = "trippy-session";
const backup = "trippy-guest-backup";
export const signedIn =
  JSON.parse(localStorage.getItem(key) ?? "null")?.google === true;
// These fields are for display only. The API verifies the bearer token.
type ProfileData = {
  sub?: string;
  email?: string;
  user_metadata?: Record<string, unknown>;
};
function profile(data: ProfileData) {
  const meta = data.user_metadata ?? {};
  const string = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const email = string(data.email) || string(meta.email);
  const name =
    string(meta.full_name) ||
    string(meta.name) ||
    email.split("@")[0] ||
    "Traveler";
  let photo = "";
  for (const candidate of [meta.avatar_url, meta.picture]) {
    const value = string(candidate);
    if (/^https:\/\/lh\d+\.googleusercontent\.com\//i.test(value)) {
      photo = value;
      break;
    }
  }
  return { name, email, photo, id: data.sub };
}
export function sessionProfile() {
  try {
    const token = JSON.parse(localStorage.getItem(key) ?? "{}").access_token;
    const payload = token
      .split(".")[1]
      .replaceAll("-", "+")
      .replaceAll("_", "/");
    return profile(
      JSON.parse(
        new TextDecoder().decode(
          Uint8Array.from(atob(payload), (c) => c.charCodeAt(0)),
        ),
      ),
    );
  } catch {
    return profile({});
  }
}
export const dictationKey =
  "trippy-dictation-" + (signedIn ? sessionProfile().id : "guest");
export async function currentProfile() {
  const { url, publishableKey } = await config();
  const token = JSON.parse(localStorage.getItem(key) ?? "{}").access_token;
  const response = await monitoredFetch("account", url + "/auth/v1/user", {
    headers: { apikey: publishableKey, Authorization: "Bearer " + token },
  });
  if (!response.ok) return;
  const user = await response.json();
  return profile({ ...user, sub: user.id });
}
async function config() {
  const url = import.meta.env.VITE_SUPABASE_URL;
  const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (url && publishableKey?.startsWith("sb_publishable_"))
    return { url, publishableKey };
  const res = await monitoredFetch("account", apiBase + "/auth/config");
  if (!res.ok) throw Error("Google sign-in requires hosted Supabase.");
  return res.json();
}
async function auth(
  settings?: { url: string; publishableKey: string },
  calendar = false,
) {
  const { url, publishableKey } = settings ?? (await config());
  const { createClient } = await import("@supabase/supabase-js");
  return createClient(url, publishableKey, {
    auth: {
      flowType: "pkce",
      // Calendar authorization must not replace the active guest or Google session.
      storage: calendar
        ? {
            getItem: (k: string) =>
              k.endsWith("-code-verifier") ? sessionStorage.getItem(k) : null,
            setItem: (k: string, v: string) => {
              if (k.endsWith("-code-verifier")) sessionStorage.setItem(k, v);
            },
            removeItem: (k: string) => sessionStorage.removeItem(k),
          }
        : sessionStorage,
      storageKey: calendar ? "trippy-calendar-auth" : "trippy-oauth",
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  }).auth;
}
const calendarKey = "trippy-calendar-return";
export type CalendarReturn = {
  tripId: string;
  token?: string;
  email?: string;
  error?: string;
};
export let calendarReturn: CalendarReturn | undefined;
export function takeCalendarReturn() {
  const value = calendarReturn;
  calendarReturn = undefined;
  return value;
}
export async function connectCalendar(tripId: string) {
  const client = await auth(undefined, true);
  const { data, error } = await client.signInWithOAuth({
    provider: "google",
    options: {
      scopes: "https://www.googleapis.com/auth/calendar.events.owned",
      redirectTo: location.origin + "/",
      skipBrowserRedirect: true,
      queryParams: { prompt: "select_account consent" },
    },
  });
  if (error || !data.url)
    throw Error("Couldn’t start Google Calendar authorization.");
  sessionStorage.setItem(calendarKey, tripId);
  location.assign(data.url);
}
export async function google() {
  sessionStorage.removeItem(calendarKey);
  const { url, publishableKey } = await config();
  const settings = await monitoredFetch("account", url + "/auth/v1/settings", {
    headers: { apikey: publishableKey },
  }).catch(() => null);
  if (!settings?.ok || !(await settings.json()).external?.google)
    throw Error(
      "Google sign-in is not enabled yet. Your guest trips are still available.",
    );
  const client = await auth({ url, publishableKey });
  const { error } = await client.signInWithOAuth({
    provider: "google",
    options: { redirectTo: location.origin + "/" },
  });
  if (error) throw Error("Could not start Google sign-in.");
}
export async function callback() {
  const params = new URLSearchParams(location.search);
  const code = params.get("code");
  const cancelled =
    params.has("error") ||
    new URLSearchParams(location.hash.slice(1)).has("error");
  const tripId = sessionStorage.getItem(calendarKey);
  sessionStorage.removeItem(calendarKey);
  if (!code && !cancelled) return;
  if (tripId && /^[a-f0-9-]{36}$/i.test(tripId)) {
    history.replaceState(null, "", "/");
    calendarReturn = { tripId };
    if (cancelled || !code) {
      calendarReturn.error =
        "Google didn’t authorize calendar access. No events were added.";
      return;
    }
    try {
      const client = await auth(undefined, true);
      const { data, error } = await client.exchangeCodeForSession(code);
      if (error || !data.session?.provider_token) throw Error();
      calendarReturn.token = data.session.provider_token;
      calendarReturn.email = data.session.user.email;
    } catch {
      calendarReturn.error =
        "Calendar authorization expired or failed. Reconnect to try again.";
    }
    return;
  }
  history.replaceState(null, "", "/");
  if (cancelled || !code) throw Error("Google sign-in cancelled.");
  const client = await auth();
  const { data, error } = await client.exchangeCodeForSession(code);
  if (error || !data.session)
    throw Error("Google sign-in failed. Please try again.");
  const previous = localStorage.getItem(key);
  if (previous && !signedIn) localStorage.setItem(backup, previous);
  const { access_token, refresh_token } = data.session;
  localStorage.setItem(
    key,
    JSON.stringify({ access_token, refresh_token, google: true }),
  );
  sessionStorage.removeItem("trippy-oauth");
  location.replace("/");
}
export async function logout() {
  const session = JSON.parse(localStorage.getItem(key) ?? "null");
  try {
    const client = await auth();
    const { error } = await client.setSession(session);
    if (!error) await client.signOut({ scope: "local" });
  } finally {
    sessionStorage.removeItem("trippy-oauth");
    const guest = localStorage.getItem(backup);
    if (guest) localStorage.setItem(key, guest);
    else localStorage.removeItem(key);
    localStorage.removeItem(backup);
    location.replace("/");
  }
}
