import { monitor, requestMonitor } from "./monitor";
import { localStore } from "./local";
import { api } from "./app";
import { memory, supabase } from "./storage";
import { sample, openRouter } from "./planner";
function required(name: string) {
  const value = process.env[name];
  if (!value)
    throw Error("Missing " + name + ". Configure .env or run pnpm demo.");
  return value;
}
const demo = process.argv.includes("--demo");
const local = process.argv.includes("--local");
const hosted = process.argv.includes("--hosted-sample");
if (!demo && !local && !hosted) {
  required("SUPABASE_SECRET_KEY");
  if (process.env.RENDER && required("TRIPPY_PROXY_SECRET").length < 32)
    throw Error("Invalid proxy configuration");
  if (process.env.OPENROUTER_MODEL !== "z-ai/glm-5.3-flash")
    throw Error(
      "Review the daily reservation before changing OPENROUTER_MODEL",
    );
  if (
    process.env.RENDER &&
    (!process.env.FRONTEND_ORIGIN || process.env.PLACE_CACHE_PATH)
  )
    throw Error("Render requires FRONTEND_ORIGIN and Supabase caching");
} else process.env.PLACE_CACHE_PATH ||= ":memory:";
const telemetry = !demo && !local && !hosted ? requestMonitor() : undefined;
const app = local
  ? api(localStore(), sample, "local")
  : demo
    ? api(memory(), sample)
    : api(
        supabase(
          required("SUPABASE_URL"),
          required("SUPABASE_PUBLISHABLE_KEY"),
        ),
        hosted
          ? sample
          : openRouter(
              required("OPENROUTER_API_KEY"),
              required("OPENROUTER_MODEL"),
              undefined,
              monitor(),
            ),
        hosted ? "hosted-sample" : "live",
        telemetry,
      );
if (!demo && !local) {
  const publishableKey = required("SUPABASE_PUBLISHABLE_KEY");
  const legacy = publishableKey.split(".")[1];
  if (
    !publishableKey.startsWith("sb_publishable_") &&
    (!legacy ||
      JSON.parse(Buffer.from(legacy, "base64url").toString()).role !== "anon")
  )
    throw Error("Use a Supabase publishable or anon key");
  app.get("/auth/config", (c) =>
    c.json({ url: required("SUPABASE_URL"), publishableKey }),
  );
}
if (telemetry) {
  const token = process.env.POSTHOG_PROJECT_KEY;
  if (token && /^phc_[A-Za-z0-9_-]+$/.test(token))
    app.get("/telemetry", (c) =>
      c.json({
        token,
        host: process.env.POSTHOG_HOST || "https://us.i.posthog.com",
      }),
    );
}
const server = Bun.serve({
  hostname:
    hosted || local || demo ? "127.0.0.1" : (process.env.HOST ?? "127.0.0.1"),
  port: hosted ? 3003 : local ? 3002 : Number(process.env.PORT || 3001),
  idleTimeout: 60,
  fetch(req, server) {
    if (
      process.env.RENDER &&
      new URL(req.url).pathname !== "/health" &&
      (!process.env.TRIPPY_PROXY_SECRET ||
        req.headers.get("X-Trippy-Proxy") !== process.env.TRIPPY_PROXY_SECRET)
    )
      return new Response("Forbidden", { status: 403 });
    if (
      ["POST", "PUT"].includes(req.method) &&
      /^\/trips(?:\/[^/]+)?$/.test(new URL(req.url).pathname)
    )
      server.timeout(req, 0);
    return app.fetch(req);
  },
});
console.log(
  "Trippy",
  hosted ? "hosted-sample" : local ? "local" : demo ? "demo" : "live",
  server.url.href,
);
