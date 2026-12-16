import assert from "node:assert/strict";
import { chromium } from "playwright";
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
try {
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
  p.setDefaultTimeout(5000);
  await p.addInitScript(() => {
    window.spoken = [];
    Object.defineProperty(window, "speechSynthesis", {
      value: {
        speak(u) {
          window.spoken.push(u.text);
          setTimeout(() => u.onend(), 20);
        },
        cancel() {},
      },
    });
    window.SpeechRecognition = class {
      start() {
        window.mic = this;
      }
      abort() {
        window.mic = null;
      }
    };
  });
  await p.goto("http://127.0.0.1:5173");
  const click = (name) =>
    p.getByRole("button", { name, exact: true }).first().click();
  const answer = async (text) => {
    await p.getByText("Listening… Stop").waitFor();
    await p.evaluate(
      (t) => window.mic.onresult({ results: [[{ transcript: t }]] }),
      text,
    );
  };
  await click("Dictate");
  await p.evaluate(() => window.mic.onerror({ error: "not-allowed" }));
  await p.getByText(/Microphone access blocked/).waitFor();
  await click("Dictate");
  await answer("I love escape rooms");
  assert.equal(
    await p.locator("[name=notes]").inputValue(),
    "I love escape rooms",
  );
  await p.locator("[name=destination]").fill("Rome");
  await p
    .getByRole("option", { name: /Rome.*Italy/ })
    .first()
    .click();
  await click("Select dates");
  await p.locator(".rdp-day_button:enabled").first().click();
  await click("Apply dates");
  await click("Meals");
  const switches = p.getByRole("switch");
  await switches.first().waitFor();
  assert.equal(await switches.count(), 3);
  assert.equal(await p.locator("[role=switch][aria-checked=true]").count(), 0);
  for (const name of ["Breakfast", "Lunch", "Dinner", "Lunch"])
    await p.getByRole("switch", { name }).click();
  await click("Interests");
  await click("Hidden gems");
  await click("Coffee");
  await click("Travel style");
  await click("A balanced day");
  assert.equal(await p.locator("textarea").count(), 1);
  assert.equal(await p.getByRole("button", { name: "Dictate" }).count(), 1);
  assert.equal(await p.getByRole("switch").count(), 0);
  await click("Travel style");
  assert.ok(await p.evaluate(() => document.body.scrollWidth <= innerWidth));
  await p.route("**/api/auth/anonymous", (r) =>
    r.fulfill({ json: { access_token: "test" } }),
  );
  await p.route("**/api/trips", (r) => r.fulfill({ status: 502 }));
  const submission = p.waitForRequest("**/api/trips");
  await click("Let’s plan my trip");
  const data = (await submission).postDataJSON();
  assert.deepEqual(data.meals, ["Breakfast", "Dinner"]);
  assert.deepEqual(
    data.answers.map((a) => a.answer),
    ["A balanced day"],
  );
  assert.equal(
    data.preferences,
    "Interests: Hidden gems, Coffee\nI love escape rooms",
  );
  console.log(
    "Single input, microphone fallback, dictation and optional selections passed.",
  );
} finally {
  await browser.close();
}
