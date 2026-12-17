import { api } from "../backend/app";
import { memory } from "../backend/storage";
import { validate } from "../backend/planner";
import { chromium } from "playwright";
import assert from "node:assert/strict";

process.env.PLACE_CACHE_PATH = ":memory:";
const db = memory();
const { access_token } = await db.login();
const session = (await db.session(access_token))!;
const brief = {
  destination: "Paris",
  start: "2027-06-20",
  end: "2027-06-20",
  currency: "EUR" as const,
  preferences: "Museums",
};
const venues = [
  "First Museum",
  "Second Museum",
  "Third Museum",
  "Fourth Museum",
  "Fifth Museum",
  "Sixth Museum",
].map((name, i) => ({
  name,
  reason: "Museum visit",
  category: "Sightseeing",
  place: {
    osm: "node/" + (100 + i),
    point: [2.34 + i * 0.001, 48.86],
    kind: "museum",
  },
}));
const plan = validate(brief, {
  days: [
    {
      activities: venues.slice(0, 3).map((a, i) => ({
        ...a,
        startHour: 9 + 3 * i,
        durationHours: 1,
        costCents: 0,
        meal: null,
      })),
    },
  ],
  recommendations: venues.slice(3),
});
const trip = (await session.save({ plan, brief }))!;
const app = api(db, async (_brief, operation) =>
  operation === "replan_day"
    ? validate(brief, {
        days: [
          {
            activities: plan.itinerary[0].activities.map((a, i) => ({
              ...a,
              ...venues[i + 3],
            })),
          },
        ],
      })
    : plan,
);
const network = globalThis.fetch;
globalThis.fetch = Object.assign(
  async () => new Response(null, { status: 503 }),
  { preconnect: network.preconnect },
);
const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.fetch });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(15000);
  await page.addInitScript(
    (token) =>
      localStorage.getItem("trippy-session") ||
      localStorage.setItem(
        "trippy-session",
        JSON.stringify({ access_token: token }),
      ),
    access_token,
  );
  await page.route("**/api/**", (r) =>
    r.continue({
      url: server.url.origin + new URL(r.request().url()).pathname.slice(4),
    }),
  );
  await page.route("**/api/auth/config", (r) =>
    r.fulfill({
      json: { url: "https://auth.example.org", publishableKey: "test" },
    }),
  );
  let denied = true,
    challenge = "";
  await page.route("https://auth.example.org/**", async (r) => {
    const u = new URL(r.request().url());
    if (u.pathname.endsWith("/authorize")) {
      assert.match(u.searchParams.get("scopes") || "", /calendar.events.owned/);
      challenge = u.searchParams.get("code_challenge")!;
      const location =
        "http://127.0.0.1:5173/" +
        (denied ? "?error=access_denied" : "?code=success");
      denied = false;
      return r.fulfill({ status: 302, headers: { location } });
    }
    const { createHash } = await import("node:crypto");
    assert.equal(
      createHash("sha256")
        .update(r.request().postDataJSON().code_verifier)
        .digest("base64url"),
      challenge,
    );
    return r.fulfill({
      json: {
        access_token: "test-oauth",
        provider_token: "mock",
        refresh_token: "refresh",
        token_type: "bearer",
        expires_in: 3600,
        user: { id: "test", email: "example@example.org" },
      },
    });
  });
  await page.goto("http://127.0.0.1:5173/");
  await page.getByText("My trips").click();
  await page.locator("button.row").click();
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  const inserted: { start: { timeZone: string; dateTime: string } }[] = [];
  await page.route(
    "https://www.googleapis.com/calendar/v3/calendars/primary/events",
    (r) => {
      assert.equal(r.request().headers().authorization, "Bearer mock");
      inserted.push(r.request().postDataJSON());
      return r.fulfill({ json: {} });
    },
  );
  await click("Export to Calendar");
  await click("Connect Google Calendar");
  await page.getByText(/didn’t authorize/).waitFor();
  await click("Connect Google Calendar");
  await page.getByText(/Connected to example@example.org/).waitFor();
  assert.equal(inserted.length, 0);
  assert.equal(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem("trippy-session")!).access_token,
    ),
    access_token,
  );
  assert.equal(
    await page.evaluate(() => JSON.stringify(sessionStorage).includes("mock")),
    false,
  );
  await click("Add Trip to Calendar");
  await page.getByText("Your trip is on Google Calendar").waitFor();
  assert.equal(inserted.length, 3);
  assert.equal(inserted[0].start.timeZone, "Europe/Paris");
  assert.equal(inserted[0].start.dateTime, "2027-06-20T07:00:00Z");
  await click("Close calendar");
  assert.equal(
    await page.locator(".timeline .hours,.timeline .stopTools").count(),
    0,
  );
  await click("Ask Trippy");
  await click("Edit stops");
  const row = page.locator(".pickStop").first();
  await row.locator("input").check();
  await page.locator(".pickStop input").nth(2).check();
  await click("Preview changes");
  await page.locator(".dayReview").waitFor();
  assert.deepEqual(
    (await page.locator(".timeline .focusStop").allTextContents()).map((t) =>
      t.trim(),
    ),
    ["Fourth Museum", "Second Museum", "Fifth Museum"],
  );
  await click("Discard");
  await click("Ask Trippy");
  await click("Edit stops");
  async function action(label: string) {
    const summary = row.locator("summary");
    if (!(await row.locator("details[open]").count())) await summary.click();
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/edit")),
      row.getByRole("button", { name: label, exact: true }).click(),
    ]);
    assert.equal(response.status(), 200);
  }
  await action("Keep");
  await row.getByText("Kept · Unlock").waitFor();
  await action("Unlock");
  await action("Move down");
  await row.getByText("Second Museum", { exact: true }).waitFor();
  await action("Replace");
  await row.locator(".optionStop").first().waitFor();
  assert.equal(await row.locator(".optionStop").count(), 3);
  await row.locator(".optionStop").first().click();
  await row.getByText("Fourth Museum", { exact: true }).waitFor();
  page.once("dialog", (dialog) => dialog.accept());
  await action("Remove");
  await page.locator("#stop-2").waitFor({ state: "detached" });
  assert.equal(
    (await session.get(trip.id))!.plan.itinerary[0].activities.length,
    2,
  );
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await click("Close assistant");
  await click("Ask Trippy");
  await click("Replan entire trip");
  await page.locator(".replan textarea").fill("More parks");
  page.once("dialog", (dialog) => dialog.accept());
  await click("Replan entire trip");
  await page.locator(".assistant").waitFor({ state: "detached" });
  assert.match((await session.get(trip.id))!.brief.preferences, /More parks/);
  console.log(
    "Mobile API editing, persistence and destination-local Google Calendar events passed",
  );
} finally {
  await browser.close();
  server.stop();
  globalThis.fetch = network;
}
