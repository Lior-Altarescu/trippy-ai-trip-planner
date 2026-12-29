import assert from "node:assert/strict";
import { chromium } from "playwright";

const url = process.env.TRIPPY_SITE_URL || "http://127.0.0.1:5173";
const api = process.env.TRIPPY_API_URL || url + "/api";
const health = await (await fetch(api + "/health")).json();
assert.equal(health.mode, process.env.TRIPPY_FIXTURE === "1" ? "fixture" : "live");
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
const owner = await browser.newPage();
const other = await browser.newPage();
const errors = [];
for (const page of [owner, other]) {
  page.setDefaultTimeout(30000);
  page.on("pageerror", (e) => errors.push(e.message));
}
const click = (name) =>
  owner.getByRole("button", { name, exact: true }).first().click();
async function action(name, method, status) {
  const [response] = await Promise.all([
    owner.waitForResponse(
      (r) =>
        r.url().startsWith(api + "/trips") && r.request().method() === method,
      { timeout: 120000 },
    ),
    click(name),
  ]);
  console.log(name, response.status());
  assert.equal(response.status(), status);
  if (status !== 204) return response.json();
}
function checkWalks({ activities }) {
  for (let i = 1; i < activities.length; i++) {
    const prev = activities[i - 1],
      stop = activities[i],
      walk = stop.walkFromPrevious;
    assert.ok(walk && walk.minutes >= 0 && walk.meters >= 0);
    const end =
      (prev.startHour + prev.durationHours) * 60 + (prev.startMinute ?? 0);
    assert.ok(
      stop.startHour * 60 + (stop.startMinute ?? 0) >= end + walk.minutes,
      "Not enough walking time",
    );
  }
}
function read(page, id) {
  return page.evaluate(
    async ({ id, api }) => {
      const session = JSON.parse(localStorage.getItem("trippy-session"));
      const res = await fetch(api + "/trips/" + id, {
        headers: { Authorization: "Bearer " + session.access_token },
      });
      return res.ok ? res.json() : res.status;
    },
    { id, api },
  );
}
async function reopen() {
  await owner.reload();
  await click("My trips");
  await owner.locator("button.row").click();
  await owner.locator("article").first().waitFor();
}
let id;
try {
  await owner.goto(url);
  await owner.locator("[name=destination]").fill("Rome");
  await owner
    .getByRole("option", { name: /Rome.*Italy/ })
    .first()
    .click();
  await click("Select dates");
  await owner.locator(".rdp-button_next").click();
  for (const i of [4, 5])
    await owner.locator(".rdp-day_button:enabled").nth(i).click();
  await click("Apply dates");
  await click("Interests");
  await click("Food");
  await click("Hidden gems");
  await click("Travel style");
  await click("A balanced day");
  await owner.locator("[name=notes]").fill("Local restaurants");
  const created = await action("Let’s plan my trip", "POST", 201);
  id = created.id;
  assert.equal(created.plan.itinerary.length, 2);
  created.plan.itinerary.forEach(checkWalks);
  assert.ok(created.plan.recommendations.length);
  assert.equal(created.brief.budgetCents, undefined);
  for (const item of [
    ...created.plan.itinerary.flatMap((d) => d.activities),
    ...created.plan.recommendations,
  ]) {
    assert.match(item.place.osm, /^(node|way|relation)\/\d+$/);
    assert.equal(item.place.point.length, 2);
  }
  await owner.locator(".pin").first().waitFor({ timeout: 20000 });
  assert.equal(
    await owner.locator(".pin").count(),
    created.plan.itinerary[0].activities.length,
  );
  await click("Recommended");
  await owner.locator(".idea").first().waitFor();
  await click("Itinerary");
  await reopen();
  assert.deepEqual(await read(owner, id), created);
  await other.goto(url);
  await other.getByRole("button", { name: "My trips" }).click();
  await other.getByText("No trips yet").waitFor();
  assert.equal(await read(other, id), 404);
  console.log("Reload and guest isolation passed");
  await click("Edit");
  await owner.locator("[name=destination]").fill("Paris");
  await owner
    .getByRole("option", { name: /Paris.*France/ })
    .first()
    .click();
  const edited = await action("Update itinerary", "PUT", 200);
  assert.equal(edited.id, id);
  assert.equal(edited.brief.destination, "Paris");
  await owner.setViewportSize({ width: 390, height: 844 });
  async function preview() {
    await click("Ask Trippy");
    await click("Replan day");
    await owner
      .locator(".replan textarea")
      .fill("Visit indoor museums only. Start at 14:00 or later.");
    const proposal = await action("Preview changes", "POST", 200);
    checkWalks(proposal);
    assert.ok(proposal.activities.every((a) => a.place?.osm));
    await owner.getByText("Save day").waitFor();
    assert.ok(
      await owner.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    assert.deepEqual(await read(owner, id), edited);
    return proposal;
  }
  await preview();
  await click("Discard");
  assert.deepEqual(await read(owner, id), edited);
  const proposal = await preview();
  const saved = await action("Save day", "PATCH", 200);
  // Route geometry is a preview overlay. Only the itinerary is persisted.
  const { previewPath, ...proposedDay } = proposal;
  assert.ok(previewPath == null || Array.isArray(previewPath));
  assert.deepEqual(saved.plan.itinerary, [
    proposedDay,
    edited.plan.itinerary[1],
  ]);
  assert.ok(saved.plan.recommendations.length);
  assert.ok(
    proposal.activities.every((a) => a.startHour >= 14),
    "AI missed the requested start time",
  );
  await reopen();
  assert.deepEqual(await read(owner, id), saved);
  console.log(
    "Mobile preview, discard, single-day update, budget and persistence passed",
  );
  owner.once("dialog", (d) => d.accept());
  await action("Delete", "DELETE", 204);
  await owner.getByText("No trips yet").waitFor();
  assert.equal(await read(owner, id), 404);
  id = undefined;
  assert.deepEqual(errors, []);
  console.log("Deletion passed. No uncaught browser errors.");
} finally {
  if (id)
    await owner
      .evaluate(
        async ({ id, api }) => {
          const s = JSON.parse(localStorage.getItem("trippy-session"));
          await fetch(api + "/trips/" + id, {
            method: "DELETE",
            headers: { Authorization: "Bearer " + s.access_token },
          });
        },
        { id, api },
      )
      .catch(() => {});
  for (const p of [owner, other]) {
    const guest = await p
      .evaluate(() => {
        const token = JSON.parse(
          localStorage.getItem("trippy-session"),
        )?.access_token;
        return (
          token &&
          JSON.parse(
            atob(token.split(".")[1].replaceAll("-", "+").replaceAll("_", "/")),
          ).sub
        );
      })
      .catch(() => null);
    if (guest) console.log("Temporary guest", guest);
  }
  await browser.close();
}
