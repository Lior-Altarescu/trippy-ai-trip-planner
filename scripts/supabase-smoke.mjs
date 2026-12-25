import { pathToFileURL } from "node:url";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function config(env) {
  const { TRIPPY_SUPABASE_URL: url, TRIPPY_SUPABASE_PUBLISHABLE_KEY: key,
    TRIPPY_SMOKE_USER_ID: userId, TRIPPY_SMOKE_EMAIL: email,
    TRIPPY_SMOKE_PASSWORD: password } = env;
  if (!url || !key || !userId || !email || !password)
    throw new Error("Smoke check configuration is incomplete");
  // Never send credentials to an arbitrary host or accept a privileged key.
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co\/?$/.test(url) || !uuid.test(userId))
    throw new Error("Invalid Supabase project URL or smoke user ID");
  let isPublicKey = key.startsWith("sb_publishable_");
  if (!isPublicKey) {
    try {
      isPublicKey = JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString()).role === "anon";
    } catch { /* Invalid legacy key. */ }
  }
  if (!isPublicKey) throw new Error("Use only a publishable or legacy anon key");
  return { url: url.replace(/\/$/, ""), key, userId, email, password };
}

export async function checkSupabase(env, request = fetch) {
  const { url, key, userId, email, password } = config(env);
  const call = async (path, stage, options = {}) => {
    let res;
    try {
      res = await request(url + path, {
        ...options,
        headers: { apikey: key, ...options.headers },
        redirect: "error",
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new Error(stage + " request failed");
    }
    if (!res.ok) throw new Error(stage + " failed (HTTP " + res.status + ")");
    return res;
  };
  const parse = async (response, stage) => {
    try { return await response.json(); }
    catch { throw new Error(stage + " returned invalid JSON"); }
  };
  const login = await call("/auth/v1/token?grant_type=password", "Authentication", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const session = await parse(login, "Authentication");
  if (typeof session?.access_token !== "string" || !session.access_token)
    throw new Error("Authentication returned no access token");
  const auth = { Authorization: "Bearer " + session.access_token };
  let failure;
  try {
    // Fail before querying if the configured identity is not the test account.
    if (session.user?.id !== userId)
      throw new Error("Unexpected smoke account identity");
    const query = new URLSearchParams({ select: "id", user_id: "eq." + userId, limit: "1" });
    const read = await call("/rest/v1/trips?" + query, "Database read", {
      method: "GET",
      headers: auth,
    });
    const rows = await parse(read, "Database read");
    // A deliberately empty dedicated account must return no rows.
    if (!Array.isArray(rows) || rows.length !== 0)
      throw new Error("Expected an empty smoke-account trip list");
  } catch (error) {
    failure = error;
  } finally {
    try {
      // Revoke only this test session, not all sessions for the account.
      await call("/auth/v1/logout?scope=local", "Sign-out", { method: "POST", headers: auth });
    } catch (error) {
      failure ??= error;
    }
  }
  if (failure) throw failure;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await checkSupabase(process.env);
    console.log("Supabase smoke check passed: authentication and RLS-protected trips read.");
  } catch (error) {
    // Only our fixed messages are expected; never log response bodies or tokens.
    console.error(error instanceof Error ? error.message : "Smoke check failed");
    process.exitCode = 1;
  }
}
