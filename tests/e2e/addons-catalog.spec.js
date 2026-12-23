import { expect, test } from "@playwright/test";
import { analyzerPanel, dismissSplash } from "./helpers";

test("the web catalog links vocal features to the installable engines", async ({ page }) => {
  await dismissSplash(page);
  const catalog = page.getByTestId("addons-capability-list");
  await expect(catalog.getByRole("button", { name: "Unavailable", exact: true })).not.toHaveCount(0);
  await expect(catalog.getByTestId("addons-cap-vocal_synth")).toContainText("No separate install is needed");
  const transform = catalog.getByTestId("addons-cap-vocal-transform");
  await expect(transform.getByRole("button")).toHaveCount(0);
  await transform.getByRole("link", { name: "Mel-Band RoFormer stems" }).click();
  await expect(page).toHaveURL(/#studio-plugin-stems-melband$/);
  await expect(catalog.locator("#studio-plugin-stems-melband")).toBeInViewport();
  await expect(catalog.getByTestId("addons-install-stems-melband")).toBeDisabled();
});

test("the web catalog lists MusicGen models without enabling installation", async ({ page }) => {
  await dismissSplash(page);
  const musicGen = page.getByTestId("addons-cap-generate");
  await musicGen.getByText("Offline MusicGen models").click();
  await expect(musicGen.getByText("Open Studio desktop to download models.")).toBeVisible();
  await expect(musicGen.getByLabel("MusicGen preset").locator("option")).toHaveCount(6);
  await expect(musicGen.getByRole("button", { name: "Download model" })).toBeDisabled();
});

test("the web analyzer links to plugin setup without offering an install", async ({ page }) => {
  await page.route("**/health", (route) => route.fulfill({
    json: {
      status: "ok",
      version: "test",
      capabilities: [{
        id: "stems-melband",
        title: "Mel-Band RoFormer stems",
        available: false,
        install_hint: "npm run sidecar:stems-melband",
      }],
    },
  }));
  await dismissSplash(page);
  const analyzer = analyzerPanel(page);
  await expect(analyzer.getByRole("button", { name: "Install", exact: true })).toHaveCount(0);
  const link = analyzer.getByRole("link", { name: "View Mel-Band RoFormer stems in Plugins" });
  await link.click();
  await expect(page).toHaveURL(/#studio-plugin-stems-melband$/);
  await expect(page.getByTestId("addons-cap-stems-melband")).toBeInViewport();
});
