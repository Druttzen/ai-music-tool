import { test, expect } from "@playwright/test";
import { analyzerPanel, dismissSplash, uploadAnalyzerAudioFixture } from "./helpers.js";

test("starts an unchecked local engine before enabling Remix", async ({ page }) => {
  await page.addInitScript(() => {
    window.__stem_test_engine_awake = true;
    document.addEventListener("click", (event) => {
      if (event.target.closest("button")?.textContent.trim() === "Start local engines") {
        window.__stem_test_engine_awake = true;
      }
    }, true);
  });
  await page.route("**/health", async (route) => {
    if (!await page.evaluate(() => window.__stem_test_engine_awake)) return route.abort();
    await route.fulfill({ json: { status: "ok", version: "test", vocal_transform_available: true,
      stems_available: true, stems_melband_available: true,
      capabilities: [{ id: "stems-melband", available: true, runtimeReady: true,
        models: { "melband-clean": true, melband: true } }] } });
  });
  await page.route("**/analyze", (route) => route.fulfill({ status: 503, json: { detail: "Use local analysis for this UI test" } }));
  await dismissSplash(page);
  const panel = analyzerPanel(page);
  await uploadAnalyzerAudioFixture(panel, "tests/fixtures/e2e-analyzer-tone.wav", "e2e-analyzer-tone.wav");
  await page.evaluate(() => {
    window.__stem_test_engine_awake = false;
    window.dispatchEvent(new CustomEvent("aimc-sidecar-refresh"));
  });
  const remix = panel.getByTestId("local-cover-remix-controls");
  await remix.getByRole("button", { name: "Remix", exact: true }).click();
  await expect(remix.getByText("not checked", { exact: true })).toBeVisible();
  await remix.getByRole("button", { name: "Start local engines" }).click();
  await expect(remix.getByRole("button", { name: "Generate remix", exact: true })).toBeEnabled();
  await expect(remix.getByText("vocal-transform", { exact: true })).toBeVisible();
  await expect(remix.getByRole("button", { name: "Set up stem separation" })).toHaveCount(0);
});

test("refreshes a repaired standard model without changing engine availability", async ({ page }) => {
  let standardCached = false;
  await page.route("**/health", (route) => route.fulfill({
    json: {
      status: "ok", version: "test", stems_available: true,
      stems_melband_available: true, vocal_transform_available: true,
      capabilities: [
        { id: "stems", available: true, runtimeReady: true, models: { htdemucs: true } },
        { id: "stems-melband", available: true, runtimeReady: true,
          models: { "melband-clean": true, melband: standardCached } },
      ],
    },
  }));
  await page.route("**/analyze", (route) => route.fulfill({ status: 503, json: { detail: "Use local analysis for this UI test" } }));
  await dismissSplash(page);
  const panel = analyzerPanel(page);
  await expect(panel.getByText("librosa ready")).toBeVisible();
  await uploadAnalyzerAudioFixture(panel, "tests/fixtures/e2e-analyzer-tone.wav", "e2e-analyzer-tone.wav");
  await panel.getByRole("combobox", { name: "Stem separation model" }).selectOption("melband");
  await expect(panel.getByRole("button", { name: "Set up Mel-Band models" })).toBeEnabled();

  standardCached = true;
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("aimc-sidecar-extras-changed")));
  await expect(panel.getByRole("button", { name: "Separate stems (Mel-Band)", exact: true })).toBeEnabled();
  await expect(panel.getByRole("combobox", { name: "Stem separation model" })).toHaveValue("melband");
});
