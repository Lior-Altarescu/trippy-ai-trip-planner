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
      activities: venues
        .slice(0, 3)
        .map((a, i) => ({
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
const app = api(db, () => plan);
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
  await page.goto("http://127.0.0.1:5173/");
  await page.getByText("My trips").click();
  await page.locator("button.row").click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByText("Export calendar").click(),
  ]);
  const ics = await Bun.file(await download.path()).text();
  assert.equal(ics.split("BEGIN:VEVENT").length, 4);
  assert.ok(ics.includes("DTSTART:20270620T070000Z"));
  const row = page.locator("#stop-0");
  const calendar = new URL(
    (await row.locator('a[href*="calendar.google"]').getAttribute("href"))!,
  );
  assert.equal(calendar.searchParams.get("ctz"), "Europe/Paris");
  assert.equal(
    calendar.searchParams.get("dates"),
    "20270620T090000/20270620T100000",
  );
  async function action(label: string) {
    const summary = row.locator("summary");
    if (!(await row.locator("details[open]").count())) await summary.click();
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/edit")),
      row.getByText(label, { exact: true }).click(),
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
  console.log(
    "Mobile API editing, persistence and destination-local Google Calendar link passed",
  );
} finally {
  await browser.close();
  server.stop();
  globalThis.fetch = network;
}
