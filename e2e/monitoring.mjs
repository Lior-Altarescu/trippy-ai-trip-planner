import { chromium } from "playwright";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readdirSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
// Only read build outputs discovered on disk, never a request-derived path.
const files = new Map();
for (const name of readdirSync("frontend/dist", {
  recursive: true,
  withFileTypes: true,
})) {
  if (!name.isFile()) continue;
  const file = name.parentPath + "/" + name.name;
  const path = file.slice("frontend/dist".length).replaceAll("\\", "/");
  if (
    /^\/(assets\/[\w.-]+|index\.html|coast\.png|google\.svg|tide\.svg)$/.test(
      path,
    )
  )
    files.set(path, readFileSync(file));
}
const server = createServer((req, res) => {
  if (req.url === "/api/telemetry") {
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        token: "phc_test_local",
        host: "https://us.i.posthog.com",
      }),
    );
    return;
  }
  const path = req.url === "/" ? "/index.html" : req.url;
  if (!files.has(path)) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.setHeader(
    "Content-Type",
    path.endsWith(".js")
      ? "text/javascript"
      : path.endsWith(".css")
        ? "text/css"
        : path === "/index.html"
          ? "text/html"
          : path.endsWith(".svg")
            ? "image/svg+xml"
            : "image/png",
  );
  res.end(files.get(path));
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
try {
  const p = await browser.newPage();
  const data = [];
  p.setDefaultTimeout(12000);
  await p.route("**/*", async (r) => {
    const url = new URL(r.request().url());
    if (url.pathname === "/api/auth/anonymous") return r.abort();
    if (url.hostname === "127.0.0.1") return r.continue();
    if (
      ["https://us.i.posthog.com", "https://us-assets.i.posthog.com"].includes(
        url.origin,
      )
    ) {
      if (url.pathname.endsWith("/posthog-recorder.js"))
        return r.fulfill({
          path: "node_modules/posthog-js/dist/posthog-recorder.js",
          contentType: "application/javascript",
        });
      const bytes = r.request().postDataBuffer();
      if (bytes)
        data.push((bytes[0] === 31 ? gunzipSync(bytes) : bytes).toString());
      return r.fulfill({
        json: {
          status: 1,
          featureFlags: {},
          sessionRecording: {
            endpoint: "/s/",
            scriptConfig: { script: "posthog-recorder" },
            recorderVersion: "v2",
          },
        },
      });
    }
    return r.abort();
  });
  await p.goto("http://127.0.0.1:" + server.address().port);
  await p.getByRole("button", { name: "Sign in with Google" }).waitFor();
  assert.equal(await p.locator(".accountPanel").count(), 0);
  await p.locator("[name=notes]").fill("private-sentinel-note");
  await p.getByText("My trips", { exact: true }).click();
  await p.getByText(/Can’t reach Trippy/).waitFor();
  await p.evaluate(() => {
    window.dispatchEvent(
      new ErrorEvent("error", { message: "private-sentinel-error" }),
    );
  });
  // Replay and analytics flush independently. Wait for both batches on slow runners.
  const expected = ["$pageview", "request_failed", "$exception", "$snapshot"];
  const deadline = Date.now() + 30000;
  let body = "";
  do {
    await p.waitForTimeout(250);
    body = data
      .map((v) =>
        v.startsWith("data=")
          ? Buffer.from(new URLSearchParams(v).get("data"), "base64").toString()
          : v,
      )
      .join("\n");
    if (expected.every((name) => body.includes(name))) break;
  } while (Date.now() < deadline);
  for (const name of expected) assert.ok(body.includes(name), name);
  assert.doesNotMatch(body, /private-sentinel|\$autocapture/);
  for (const flag of ["doNotTrack", "globalPrivacyControl"]) {
    const privatePage = await browser.newPage();
    await privatePage.addInitScript((name) => {
      Object.defineProperty(navigator, name, {
        value: name === "doNotTrack" ? "1" : true,
      });
    }, flag);
    let requests = 0;
    await privatePage.route("**/telemetry", (r) => {
      requests++;
      return r.abort();
    });
    await privatePage.goto(p.url());
    await privatePage.locator("[name=notes]").waitFor();
    await privatePage.waitForTimeout(200);
    assert.equal(requests, 0, flag);
    await privatePage.close();
  }
  console.log(
    "Pageviews, failed requests and sanitized exceptions verified with masked replay enabled",
  );
} finally {
  await browser.close();
  server.close();
}
