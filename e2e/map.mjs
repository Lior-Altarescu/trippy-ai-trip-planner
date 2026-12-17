import assert from "node:assert/strict";
import { chromium } from "playwright";
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
try {
  for (const width of [390, 1280]) {
    const page = await browser.newPage({
      hasTouch: width === 390,
      viewport: { width, height: 900 },
    });
    page.setDefaultTimeout(4000);
    const places = [
      {
        name: "American Museum of Natural History",
        website: "https://example.com/museum",
        point: [34.76855, 32.06837],
      },
      { name: "Rothschild Boulevard", point: [34.76865, 32.06847] },
      null,
    ];
    const activities = places.map((p, i) => ({
      name: p?.name ?? "Unmapped cafe",
      ...(p ? { place: { point: p.point } } : {}),
      startHour: 9 + i * 2,
      ...(i === 1
        ? { startMinute: 6, walkFromPrevious: { minutes: 6, meters: 400 } }
        : {}),
      durationHours: 1,
      costCents: 1250,
    }));
    const date = "2027-05-10";
    await page.addInitScript(() =>
      localStorage.setItem(
        "trippy-session",
        JSON.stringify({ access_token: "test" }),
      ),
    );
    await page.addInitScript(() =>
      localStorage.setItem("trippy-currency", "EUR"),
    );
    let ratesRequests = 0;
    await page.route("**/api/rates", (r) => {
      ratesRequests++;
      return r.fulfill({ json: { EUR: { rate: 0.8, date: "2027-05-10" } } });
    });
    const trip = {
      id: "test",
      brief: {
        destination: "Tel Aviv",
        currency: "USD",
        start: date,
        end: date,
      },
      plan: {
        recommendations: ["Far", "Near", "Unknown"].map((name) => ({
          name,
          category: "Sightseeing",
          reason: "Example",
        })),
        itinerary: [{ date, activities }],
        totalCents: 3750,
      },
    };
    const proposed = {
      date,
      activities: [{ ...activities[0], name: "New museum" }],
    };
    let saved = false;
    await page.route("**/api/trips/test/days/" + date, (r) => {
      if (r.request().method() === "PATCH") {
        assert.deepEqual(r.request().postDataJSON(), {
          activities: proposed.activities,
        });
        saved = true;
        return r.fulfill({
          json: { ...trip, plan: { ...trip.plan, itinerary: [proposed] } },
        });
      }
      return r.fulfill({ json: proposed });
    });
    await page.route("**/api/trips", (r) => r.fulfill({ json: [trip] }));
    const ready = Promise.withResolvers();
    let routeRequests = 0;
    await page.route("**/route", async (r) => {
      routeRequests++;
      await ready.promise;
      return r.fulfill({
        json: {
          detours: [
            { meters: 2100, before: 0 },
            { meters: 120, before: 1 },
            null,
          ],
          center: [34.78, 32.08],
          places: saved ? [{ ...places[0], name: "New museum" }] : places,
          legs: [null, null],
          path: [],
        },
      });
    });
    await page.goto("http://127.0.0.1:5173/");
    await page.getByText("My trips").click();
    await page.locator("button.row").click();
    await page.locator(".pin").first().waitFor();
    await page.locator("#stop-0 .stopNumber").click();
    const popup = page
      .locator(".leaflet-popup")
      .filter({ hasText: places[0].name });
    await popup.waitFor();
    const assertIsolated = async (number) => {
      assert.deepEqual(await page.locator(".pin").allTextContents(), [number]);
      await page.locator(".placeLabel").first().waitFor({ state: "detached" });
    };
    await assertIsolated("1");
    ready.resolve();
    await page
      .locator('.links a[href="https://example.com/museum"]')
      .waitFor({ state: "attached" });
    await popup.waitFor();
    await assertIsolated("1");
    await page.waitForFunction(() => {
      const map = document.querySelector(".leafMap").getBoundingClientRect();
      const pin = document.querySelector(".pin").getBoundingClientRect();
      return (
        Math.abs(pin.x + pin.width / 2 - map.x - map.width / 2) < 2 &&
        Math.abs(pin.y + pin.height / 2 - map.y - map.height / 2) < 2
      );
    });
    await page.getByRole("button", { name: "Show all stops" }).click();
    const label = page.locator(".placeLabel");
    await label.waitFor({ state: "detached" });
    const second = page.locator(".pin").last();
    if (width === 1280) {
      await second.hover();
      await label.waitFor();
      assert.equal(await label.innerText(), places[1].name);
      await page.mouse.move(0, 0);
      await label.waitFor({ state: "detached" });
      await second.click();
    } else {
      await second.tap();
    }
    await page.locator(".leaflet-popup").getByText(places[1].name).waitFor();
    await page.waitForFunction(() => {
      const row = document.querySelector('#stop-1[aria-current="location"]');
      if (!row) return false;
      const rect = row.getBoundingClientRect();
      return rect.top >= 0 && rect.bottom <= window.innerHeight;
    });
    await assertIsolated("2");
    await page.getByRole("button", { name: "Show all stops" }).click();
    await label.waitFor({ state: "detached" });
    assert.equal(await page.locator(".mappedStop[aria-current]").count(), 0);
    assert.equal(
      await page.locator(".transfer").innerText(),
      "6 min walk · 400 m",
    );
    assert.equal(await page.locator(".row time").nth(1).innerText(), "11:06");
    assert.equal(
      await page.locator(".links a[href*=openstreetmap]").count(),
      0,
    );
    const maps = new URL(
      await page.locator(".links a").first().getAttribute("href"),
    );
    assert.equal(
      maps.searchParams.get("query"),
      "American Museum of Natural History, Tel Aviv",
    );
    const globe = page.locator(".links .website").first();
    assert.equal(await globe.getAttribute("title"), "American Museum website");
    assert.equal(
      await globe.getAttribute("href"),
      "https://example.com/museum",
    );
    assert.match(
      await page.locator(".links .website").nth(1).getAttribute("href"),
      /google.com\/search/,
    );
    assert.equal(await globe.innerText(), "");
    const assertHidden = async () => {
      assert.equal(await page.locator(".costs, .row > b").count(), 0);
      assert.doesNotMatch(
        await page.locator(".workspace").innerText(),
        /[$€]|New trip total|Estimated prices|cost estimates|Show costs in/i,
      );
    };
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    await assertHidden();
    await click("Ask Trippy");
    await click("Replan day");
    await page.locator(".replan textarea").fill("An extra museum");
    await click("Preview changes");
    await page.getByText("Suggested day", { exact: true }).waitFor();
    await assertHidden();
    assert.equal(await page.locator(".assistant").count(), 0);
    assert.equal(await page.locator(".timeline .row").count(), 1);
    await page
      .locator("#stop-0 .focusStop")
      .filter({ hasText: "New museum" })
      .waitFor();
    await page.locator(".pin").click();
    await page.locator(".leaflet-popup").getByText("New museum").waitFor();
    assert.equal(
      await page.evaluate(() => document.body.scrollWidth <= innerWidth),
      true,
    );
    await click("Revise");
    assert.equal(
      await page.locator(".replan textarea").inputValue(),
      "An extra museum",
    );
    await click("Preview changes");
    await click("Discard");
    await page
      .locator("#stop-0 .focusStop")
      .filter({ hasText: places[0].name })
      .waitFor();
    assert.equal(routeRequests, 1);
    assert.equal(ratesRequests, 0);
    const map = page.locator(".leafMap");
    await map.evaluate((el) => el.scrollIntoView({ block: "center" }));
    assert.equal(
      await page
        .locator(".side")
        .evaluate((el) => getComputedStyle(el).position),
      "static",
    );
    if (width === 390) {
      const session = await page.context().newCDPSession(page);
      const y = (await map.boundingBox()).y + 180;
      const start = await page.evaluate(() => window.scrollY);
      const transform = () =>
        page.locator(".leaflet-map-pane").evaluate((el) => el.style.transform);
      const before = await transform();
      for (const [type, dy] of [
        ["touchStart", 0],
        ["touchMove", 50],
        ["touchMove", 120],
        ["touchEnd", 120],
      ]) {
        await session.send("Input.dispatchTouchEvent", {
          type,
          touchPoints: type === "touchEnd" ? [] : [{ x: 170, y: y - dy }],
        });
      }
      await page.waitForFunction((start) => window.scrollY > start, start);
      assert.equal(await transform(), before);
      await page.getByText("Move map", { exact: true }).click();
      await page.getByText("Done moving map").click();
    }
    await page.locator("#stop-0 .stopNumber").click();
    await page
      .locator(".leaflet-popup")
      .getByText("American Museum of Natural History")
      .waitFor();
    await page.locator("#stop-1 time").click();
    await page
      .locator(".leaflet-popup")
      .getByText("Rothschild Boulevard")
      .waitFor();
    await assertIsolated("2");
    await page.getByRole("button", { name: "Show all stops" }).click();
    assert.equal(await page.locator(".pin").count(), 2);
    await page.locator("#stop-0 button.focusStop").press("Enter");
    await page
      .locator(".leaflet-popup")
      .getByText("American Museum of Natural History")
      .waitFor();
    assert.equal(await page.locator(".mapFoot a").count(), 0);
    assert.match(
      await page.locator(".row a.focusStop").getAttribute("href"),
      /google.com\/maps.*Unmapped%20cafe/,
    );
    await page.getByRole("button", { name: "Recommended" }).click();
    assert.deepEqual(await page.locator(".idea strong").allTextContents(), [
      "Near",
      "Far",
      "Unknown",
    ]);
    assert.match(await page.locator(".detour").first().innerText(), /120 m/);
    await click("Ask Trippy");
    await click("Replan day");
    await page.locator(".replan textarea").fill("An extra museum");
    await click("Preview changes");
    await click("Save day");
    await page.locator(".dayReview").waitFor({ state: "detached" });
    assert.equal(saved, true);
    await page
      .locator("#stop-0 .focusStop")
      .filter({ hasText: "New museum" })
      .waitFor();
    await page.close();
    console.log(
      "Map labels, stop selection and unmatched stops passed at",
      width,
    );
  }
} finally {
  await browser.close();
}
