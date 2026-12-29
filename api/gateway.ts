import { createHmac } from "node:crypto";
import { isIP } from "node:net";

export default {
  async fetch(req: Request) {
    const {
      VITE_API_ORIGIN: origin,
      TRIPPY_PROXY_SECRET: key,
      TURNSTILE_SECRET_KEY: secret,
      VITE_TURNSTILE_SITE_KEY: site,
    } = process.env;
    const fail = (status: number, error: string) =>
      Response.json({ error }, { status });
    if (!origin?.startsWith("https://") || !key || key.length < 32)
      return fail(503, "Gateway unavailable");
    const url = new URL(req.url);
    const path =
      url.pathname === "/api/gateway"
        ? "/" + (url.searchParams.get("route") || "")
        : url.pathname.slice(4);
    url.searchParams.delete("route");
    if (
      !url.pathname.startsWith("/api/") ||
      !/^\/(?:trips(?:\/[a-zA-Z0-9-]+)*|auth\/(?:config|refresh|anonymous)|health|telemetry|cities|rates)$/.test(
        path,
      )
    )
      return fail(404, "Unknown route");
    const ip =
      req.headers.get("x-vercel-forwarded-for") ||
      req.headers.get("x-real-ip") ||
      "";
    if (!isIP(ip)) return fail(503, "Client identity unavailable");
    if (req.headers.get("sec-fetch-site") === "cross-site")
      return fail(403, "Forbidden");
    const headers = new Headers({
      "X-Trippy-Proxy": key,
      "X-Trippy-Guest": createHmac("sha256", key).update(ip).digest("hex"),
    });
    for (const name of ["authorization", "content-type"]) {
      const value = req.headers.get(name);
      if (value) headers.set(name, value);
    }
    let body: ArrayBuffer | undefined;
    if (req.body) {
      const buffer = new Uint8Array(16384);
      const reader = req.body.getReader();
      let size = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value.length > buffer.length - size) {
            void reader.cancel().catch(() => {});
            return fail(413, "Request too large");
          }
          buffer.set(value, size);
          size += value.length;
        }
        body = buffer.buffer.slice(0, size);
      } finally {
        reader.releaseLock();
      }
    }
    const signup = req.method === "POST" && path === "/auth/anonymous";
    if (
      signup ||
      (["POST", "PUT"].includes(req.method) &&
        path.startsWith("/trips") &&
        !path.endsWith("/edit"))
    ) {
      if (!secret || !site) return fail(503, "Verification unavailable");
      const token = req.headers.get("x-turnstile-token");
      if (!token || token.length > 2048)
        return fail(403, "Verification required");
      const result = await fetch(
        "https://challenges.cloudflare.com/turnstile/v0/siteverify",
        {
          method: "POST",
          body: new URLSearchParams({ secret, response: token }),
          signal: AbortSignal.timeout(8000),
        },
      )
        .then((r) => r.json())
        .catch(() => null);
      if (
        !result?.success ||
        result.hostname !== url.hostname ||
        result.action !== (signup ? "signup" : "plan")
      )
        return fail(403, "Verification failed");
    }
    const response = await fetch(new URL(path + url.search, origin), {
      method: req.method,
      headers,
      body,
      redirect: "error",
      signal: req.signal,
    });
    const outgoing = new Headers({ "Cache-Control": "private, no-store" });
    for (const name of ["content-type", "x-request-id", "retry-after"]) {
      const value = response.headers.get(name);
      if (value) outgoing.set(name, value);
    }
    return new Response(response.body, {
      status: response.status,
      headers: outgoing,
    });
  },
};
