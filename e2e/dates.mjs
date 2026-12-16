import assert from "node:assert/strict";
import { chromium } from "playwright";

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
try {
  for (const width of [390, 1280]) {
    const page = await browser.newPage({
      viewport: { width, height: 840 },
      timezoneId: "Asia/Jerusalem",
    });
    await page.clock.setFixedTime(new Date("2026-12-16T10:00:00Z"));
    await page.goto("http://127.0.0.1:5173");
    const field = page.locator("button.field");
    const choose = (n) =>
      page
        .locator(".rdp-day_button")
        .filter({ hasText: new RegExp("^" + n + "$") })
        .click();
    const apply = () => page.getByText("Apply dates").click();
    await field.click();
    await choose(17);
    await choose(20);
    await apply();
    assert.match(await field.innerText(), /Dec 17 – Dec 20/);
    await field.click();
    await choose(19);
    await choose(22);
    await apply();
    assert.match(await field.innerText(), /Dec 19 – Dec 22/);
    await field.click();
    await choose(17);
    assert.ok(
      await page
        .locator(".rdp-day_button")
        .filter({ hasText: /^30$/ })
        .isEnabled(),
    );
    await choose(30);
    await apply();
    assert.match(await field.innerText(), /Dec 17 – Dec 30/);
    await field.click();
    await choose(30);
    await page.locator(".rdp-button_next").click();
    await choose(2);
    await apply();
    assert.match(await field.innerText(), /Dec 30, 2026 – Jan 2, 2027/);
    await field.click();
    await page.getByText("Clear dates").click();
    await page.keyboard.press("Escape");
    assert.match(await field.innerText(), /Dec 30, 2026 – Jan 2/);
    await field.click();
    await choose(30);
    await apply();
    assert.match(await field.innerText(), /Dec 30, 2026/);
    await field.click();
    await choose(5);
    await page.locator(".rdp-button_next").click();
    await page.locator(".rdp-button_next").click();
    await choose(15);
    assert.match(await page.locator(".date-hint").innerText(), /73 days/);
    await apply();
    assert.match(await field.innerText(), /Dec 5, 2026 – Feb 15, 2027/);
    console.log("Date selection passed at", width);
    await page.close();
  }
} finally {
  await browser.close();
}
