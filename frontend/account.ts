import { monitoredFetch } from "./telemetry";
import { apiBase } from "./client";
const key = "trippy-session";
const backup = "trippy-guest-backup";
export const signedIn =
  JSON.parse(localStorage.getItem(key) ?? "null")?.google === true;
// Display only. The API verifies the bearer token independently.
export function googlePhoto(): string | undefined {
  if (!signedIn) return;
  try {
    const { access_token } = JSON.parse(localStorage.getItem(key) ?? "{}");
    const payload = access_token
      .split(".")[1]
      .replaceAll("-", "+")
      .replaceAll("_", "/");
    const { user_metadata } = JSON.parse(atob(payload));
    const url = new URL(user_metadata.avatar_url || user_metadata.picture);
    if (
      url.protocol === "https:" &&
      /^lh\d+\.googleusercontent\.com$/.test(url.hostname) &&
      !url.username &&
      !url.password &&
      !url.port
    )
      return url.href;
  } catch {
    return;
  }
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
async function auth(settings?: { url: string; publishableKey: string }) {
  const { url, publishableKey } = settings ?? (await config());
  const { createClient } = await import("@supabase/supabase-js");
  return createClient(url, publishableKey, {
    auth: {
      flowType: "pkce",
      storage: sessionStorage,
      storageKey: "trippy-oauth",
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  }).auth;
}
export async function google() {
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
  if (!code && !cancelled) return;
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
