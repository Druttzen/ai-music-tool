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
