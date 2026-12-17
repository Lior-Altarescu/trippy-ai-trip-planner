import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
});
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(7000);
  const origin = "http://127.0.0.1:5173";
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const now = Math.floor(Date.now() / 1000);
  const encode = (x) => Buffer.from(JSON.stringify(x)).toString("base64url");
  const token =
    encode({ alg: "HS256" }) +
    "." +
    encode({
      user_metadata: {},
      sub: "test",
      exp: now + 3600,
      iat: now,
    }) +
    ".ZmFrZQ";
  const user = {
    id: "test",
    aud: "authenticated",
    role: "authenticated",
    app_metadata: { provider: "google" },
    email: "traveler@example.org",
    user_metadata: {
      full_name: "Zoë Park",
      avatar_url: "https://lh3.googleusercontent.com/test",
    },
  };
  await page.route("**/api/auth/config", (r) =>
    r.fulfill({
      json: { url: "https://auth.example.com", publishableKey: "test" },
    }),
  );
  let enabled = false,
    challenge = "";
  await page.route("https://auth.example.com/**", async (r) => {
    const url = new URL(r.request().url());
    if (url.pathname.endsWith("/settings"))
      return r.fulfill({ json: { external: { google: enabled } } });
    if (url.pathname.endsWith("/authorize")) {
      assert.equal(url.searchParams.get("provider"), "google");
      challenge = url.searchParams.get("code_challenge");
      return r.fulfill({
        status: 302,
        headers: { location: origin + "/?code=test" },
      });
    }
    if (url.pathname.endsWith("/token")) {
      const { createHash } = await import("node:crypto");
      const { code_verifier } = r.request().postDataJSON();
      assert.equal(
        createHash("sha256").update(code_verifier).digest("base64url"),
        challenge,
      );
      return r.fulfill({
        json: {
          access_token: token,
          refresh_token: "refresh",
          expires_in: 3600,
          token_type: "bearer",
          user,
        },
      });
    }
    if (url.pathname.endsWith("/logout")) return r.fulfill({ status: 204 });
    return r.fulfill({ json: user });
  });
  await page.route("https://lh3.googleusercontent.com/test", (r) =>
    r.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36"/>',
    }),
  );
  await page.goto(origin + "/?error=access_denied#error=access_denied");
  await page.getByText("Google sign-in cancelled.").waitFor();
  assert.equal(page.url(), origin + "/");
  assert.equal(await page.locator(".accountPanel button").count(), 1);
  await page.waitForFunction(
    () => document.querySelector(".googleLogin img")?.naturalWidth > 0,
  );
  await page.keyboard.press("Escape");
  await page.goto(origin);
  await page.evaluate(() =>
    localStorage.setItem(
      "trippy-session",
      JSON.stringify({ access_token: "guest" }),
    ),
  );
  await click("Sign in");
  await click("Sign in with Google");
  await page.getByText(/not enabled yet/).waitFor();
  enabled = true;
  await click("Sign in with Google");
  await click("Account");
  assert.ok(challenge);
  const avatar = page.locator(".guest img");
  await avatar.waitFor();
  await page.getByText("Zoë Park").waitFor();
  await page.getByText("traveler@example.org").waitFor();
  await click("Preferences");
  await page.locator(".prefBody select").selectOption("he-IL");
  await page.locator(".prefTags button").first().click();
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".accountPanel").count(), 0);
  await click("Account");
  await page.locator("h1").click();
  assert.equal(await page.locator(".accountPanel").count(), 0);
  await click("Account");
  await page.waitForFunction(
    () => document.querySelector(".guest img")?.naturalWidth > 0,
  );
  assert.equal(await page.locator(".saveHint").count(), 0);
  await avatar.evaluate((img) => img.dispatchEvent(new Event("error")));
  await page
    .locator(".guest img")
    .evaluate((img) => img.dispatchEvent(new Event("error")));
  await page.locator(".guest img").waitFor({ state: "detached" });
  assert.equal(await page.locator(".guest .face").textContent(), "ZP");
  await click("Sign out");
  await page.getByRole("button", { name: "Sign in", exact: true }).waitFor();
  assert.equal(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem("trippy-session")).access_token,
    ),
    "guest",
  );
  console.log(
    "Mock Google PKCE, disabled provider, logout and guest restoration passed",
  );
} finally {
  await browser.close();
}
