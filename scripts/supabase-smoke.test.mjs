import assert from "node:assert/strict";
import test from "node:test";
import { checkSupabase } from "./supabase-smoke.mjs";

const env = {
  TRIPPY_SUPABASE_URL: "https://example.supabase.co",
  TRIPPY_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_fixture",
  TRIPPY_SMOKE_USER_ID: "12345678-1234-4123-8123-123456789abc",
  TRIPPY_SMOKE_EMAIL: "smoke@example.invalid",
  TRIPPY_SMOKE_PASSWORD: "test-password-not-a-secret",
};

function fixture({ wrongUser = false, rows = [], failRead = false,
  failLogin = false, failLogout = false } = {}) {
  const calls = [];
  const request = async (url, options) => {
    calls.push({ url, options });
    if (url.includes("/token?")) {
      return new Response(JSON.stringify({
        access_token: "fixture-token", user: { id: wrongUser ? "other" : env.TRIPPY_SMOKE_USER_ID },
      }), { status: failLogin ? 401 : 200 });
    }
    if (url.includes("/rest/")) return new Response(JSON.stringify(rows), { status: failRead ? 503 : 200 });
    if (url.includes("/logout?")) return new Response(null, { status: failLogout ? 503 : 204 });
    throw Error("Unexpected request");
  };
  return { request, calls };
}

test("authenticates, reads only IDs owned by empty smoke account, signs out locally", async () => {
  const { request, calls } = fixture();
  await checkSupabase(env, request);
  assert.deepEqual(calls.map(({ options }) => options.method), ["POST", "GET", "POST"]);
  const read = new URL(calls[1].url);
  assert.equal(read.pathname, "/rest/v1/trips");
  assert.equal(read.searchParams.get("select"), "id");
  assert.equal(read.searchParams.get("user_id"), "eq." + env.TRIPPY_SMOKE_USER_ID);
  assert.equal(read.searchParams.get("limit"), "1");
  assert.equal(calls[1].options.headers.Authorization, "Bearer fixture-token");
  assert.equal(new URL(calls[2].url).searchParams.get("scope"), "local");
  assert.ok(calls.every(({ options }) => options.redirect === "error"));
});

test("refuses a wrong account before querying trips", async () => {
  const { request, calls } = fixture({ wrongUser: true });
  await assert.rejects(checkSupabase(env, request), /Unexpected smoke account/);
  assert.equal(calls.length, 2);
  assert.ok(calls[1].url.includes("/logout?"));
});

test("database errors fail the check and still clean up the session", async () => {
  const { request, calls } = fixture({ failRead: true });
  await assert.rejects(checkSupabase(env, request), /Database read failed \(HTTP 503\)/);
  assert.ok(calls[2].url.includes("/logout?"));
});

test("unexpected rows fail without logging any contents", async () => {
  const { request } = fixture({ rows: [{ id: "unexpected" }] });
  await assert.rejects(checkSupabase(env, request), /Expected an empty smoke-account/);
});

test("authentication errors fail without making a database request", async () => {
  const { request, calls } = fixture({ failLogin: true });
  await assert.rejects(checkSupabase(env, request), /Authentication failed \(HTTP 401\)/);
  assert.equal(calls.length, 1);
});

test("sign-out errors fail the check", async () => {
  const { request } = fixture({ failLogout: true });
  await assert.rejects(checkSupabase(env, request), /Sign-out failed/);
});

test("invalid config never makes a network request", async () => {
  const { request, calls } = fixture();
  await assert.rejects(checkSupabase({ ...env, TRIPPY_SMOKE_PASSWORD: "" }, request), /incomplete/);
  await assert.rejects(checkSupabase({ ...env, TRIPPY_SUPABASE_URL: "https://example.invalid" }, request), /Invalid Supabase/);
  await assert.rejects(checkSupabase({ ...env, TRIPPY_SUPABASE_PUBLISHABLE_KEY: "not-a-public-key" }, request), /Use only a publishable/);
  assert.equal(calls.length, 0);
});
