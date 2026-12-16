import assert from "node:assert/strict";
import { chromium } from "playwright";
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
try {
  for (const width of [390, 1280]) {
    const page = await browser.newPage({
      viewport: { width, height: 840 },
      hasTouch: true,
    });
    page.setDefaultTimeout(5000);
    await page.goto("http://127.0.0.1:5173");
    const input = page.getByRole("combobox", { name: "Destination" });
    await input.fill("Tel aviv");
    const option = page.getByRole("option", { name: /Tel Aviv.*Israel/ });
    await option.waitFor();
    if (width === 390) await option.tap();
    else {
      await input.press("ArrowDown");
      await input.press("Enter");
    }
    assert.equal(await input.inputValue(), "Tel Aviv, Israel");
    assert.equal(await page.locator("[name=cityId]").inputValue(), "293397");
    await input.fill("notarealcityxyz");
    await page.getByText(/No cities found/).waitFor();
    assert.equal(await input.evaluate((e) => e.checkValidity()), false);
    assert.equal(await page.locator("[name=cityId]").inputValue(), "");
    await input.fill("London");
    await page.getByRole("option", { name: /London.*Canada/ }).click();
    assert.match(await input.inputValue(), /Canada/);
    await page.close();
    console.log("City selection passed at", width);
  }
} finally {
  await browser.close();
}
