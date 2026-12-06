import { expect, test } from "@playwright/test";
test("offline experiment: FAIL, repair, PASS, cap; deep-link docs use no external services", async ({
  page,
}) => {
  const errors: string[] = [];
  const unexpected: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("http://127.0.0.1:4173/") && !url.includes("/api/"))
      return route.continue();
    unexpected.push(url);
    return route.abort();
  });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: /Your agent writes code/ }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Try the simulator ↗" }).click();
  await page.getByRole("button", { name: "Run simulated test ↗" }).click();
  await expect(page.getByText("ADV_NAME_MISSING")).toBeVisible();
  await page
    .getByRole("button", { name: "Apply the repair & retest →" })
    .click();
  await page.getByRole("button", { name: "Radio", exact: true }).click();
  await page.getByRole("button", { name: "Run simulated test ↗" }).click();
  await expect(page.getByText("ADV_NAME_MATCH")).toBeVisible();
  await page.getByRole("button", { name: "Try a third purchase ↗" }).click();
  await expect(page.getByRole("status")).toContainText("RunCapExceeded");
  await page.goto("/docs");
  await expect(
    page.getByRole("heading", { name: "One source of truth." }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("link", { name: "Download agent guide ↓" }),
  ).toBeVisible();
  const guide = await page.request.get("/agent-guide.txt");
  expect(guide.status()).toBe(200);
  expect(await guide.text()).toContain("claim_timeout");
  expect(await guide.text()).toContain("firmware/example/main/ble_adv.c");
  expect(unexpected).toEqual([]);
  expect(errors).toEqual([]);
});
test("all four pages fit 390px and support reduced motion; live offline keeps MCP setup usable", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/api/availability", (r) =>
    r.fulfill({
      json: {
        status: "Offline",
        reason: "Bench offline",
        liveSessionsAvailable: false,
      },
    }),
  );
  for (const path of ["/", "/simulator", "/live", "/docs"]) {
    await page.goto(path);
    await expect(page.locator("h1")).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      path,
    ).toBe(false);
  }
  await page.goto("/live");
  await expect(
    page.getByRole("heading", { name: "Give your agent the tools." }),
  ).toBeVisible();
  await page.getByText("Inspect previous hardware measurements").click();
  await expect(
    page.getByRole("link", { name: /Reserve \(3d362dc8…f74798\) on Signet Explorer/i }),
  ).toHaveAttribute(
    "href",
    "https://signet.tachibtcscan.com/tx/3d362dc80700e6fe39f58535ffe3bba8b3fd576776d3ffe4d4eb780fb6f74798",
  );
  await page.getByText(/Evidence, transaction proofs & provenance/i).click();
  await expect(
    page.getByTestId("tx-proof-session-7-paid-fail").getByRole("link", {
      name: /View on Signet Explorer/i,
    }).first(),
  ).toHaveAttribute(
    "href",
    "https://signet.tachibtcscan.com/tx/3d362dc80700e6fe39f58535ffe3bba8b3fd576776d3ffe4d4eb780fb6f74798",
  );
  await page.getByText(/ENSv2 Discovery & Contract Deploy Proofs/i).click();
  await expect(
    page.getByRole("link", { name: /View on Sepolia Etherscan/i }),
  ).toHaveAttribute(
    "href",
    "https://sepolia.etherscan.io/tx/0x1b86e34216c361b47dffa73c4f123332a6f65853ab0f80dd8f916c49c4c75af4",
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    "/live recorded + tx proofs open at 390px",
  ).toBe(false);
});
