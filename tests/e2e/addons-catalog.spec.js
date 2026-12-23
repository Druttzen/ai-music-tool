import { expect, test } from "@playwright/test";
import { dismissSplash } from "./helpers";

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
