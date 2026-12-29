import { expect, test } from "bun:test";
import gateway from "../api/gateway";
test("gateway verifies Turnstile before forwarding, replaces caller identity and strips private headers", async () => {
  const previous = { ...process.env },
    original = globalThis.fetch;
  const key = crypto.randomUUID();
  let action = "plan";
  const calls: string[] = [];
  try {
    Object.assign(process.env, {
      VITE_API_ORIGIN: "https://api.example.org",
      TRIPPY_PROXY_SECRET: key,
      TURNSTILE_SECRET_KEY: "test",
      VITE_TURNSTILE_SITE_KEY: "test",
    });
    globalThis.fetch = Object.assign(
      async (url: URL | string | Request, init?: RequestInit) => {
        calls.push(String(url));
        if (String(url).startsWith("https://challenges.cloudflare.com/"))
          return Response.json({
            success: true,
            action,
            hostname: "app.example.org",
          });
        const headers = new Headers(init?.headers);
        expect(headers.get("X-Trippy-Proxy")).toBe(key);
        expect(headers.get("X-Trippy-Guest")).toMatch(/^[a-f0-9]{64}$/);
        expect(headers.has("x-turnstile-token")).toBe(false);
        return Response.json({}, { headers: { "X-Trippy-Proxy": key } });
      },
      { preconnect: original.preconnect },
    );
    const send = (token: string, path = "trips", body?: string) =>
      gateway.fetch(
        new Request("https://app.example.org/api/" + path, {
          method: "POST",
          body,
          headers: {
            "x-vercel-forwarded-for": "192.0.2.3",
            "X-Trippy-Guest": "untrusted",
            "X-Turnstile-Token": token,
          },
        }),
      );
    expect((await send("")).status).toBe(403);
    expect((await send("test", "trips", "x".repeat(16385))).status).toBe(413);
    expect(calls.length).toBe(0);
    const response = await send("test", "trips", "x".repeat(16384));
    expect(calls.length).toBe(2);
    expect(response.headers.has("X-Trippy-Proxy")).toBe(false);
    expect(response.status).toBe(200);
    expect((await send("test", "auth/anonymous")).status).toBe(403);
    action = "signup";
    expect((await send("test", "auth/anonymous")).status).toBe(200);
    expect((await send("test")).status).toBe(403);
    delete process.env.TURNSTILE_SECRET_KEY;
    expect((await send("test")).status).toBe(503);
    delete process.env.VITE_TURNSTILE_SITE_KEY;
    expect((await send("test")).status).toBe(503);
    expect((await send("test", "auth/anonymous")).status).toBe(503);
    expect((await send("", "auth/refresh")).status).toBe(200);
  } finally {
    globalThis.fetch = original;
    for (const name of [
      "VITE_API_ORIGIN",
      "TRIPPY_PROXY_SECRET",
      "TURNSTILE_SECRET_KEY",
      "VITE_TURNSTILE_SITE_KEY",
    ]) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  }
});
