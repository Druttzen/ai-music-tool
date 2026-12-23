/** @vitest-environment happy-dom */
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  desktop: true,
  env: { mode: "writable", writable: true },
  installed: new Set(),
  health: null,
  nativeStatus: null,
  install: vi.fn(),
  prepareModel: vi.fn(),
  fetchHealth: vi.fn(),
  status: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("../app/hooks/use-desktop-host", () => ({ useDesktopHost: () => mocks.desktop }));
vi.mock("../app/context/project-workspace-context", () => ({
  useProjectWorkspaceActions: () => ({ setStatusWithTime: mocks.status, refreshSidecarCapabilities: mocks.refresh }),
  useProjectWorkspaceAnalyzerState: () => ({ sidecarAiStatus: "ready" }),
}));
vi.mock("../app/components/ui-blocks", () => ({ Panel: ({ children }) => children }));
vi.mock("../app/components/guided-focus-panel", () => ({ GuidedFocusPanel: ({ children }) => children }));
vi.mock("../app/lib/desktop-addon-host", () => ({
  CANVAS_ADDON: { title: "Canvas" }, CANVAS_DESKTOP_REQUIRED: "Desktop required",
  getCanvasAddonStatus: async () => ({ installed: false }),
  formatCanvasInstallStatus: vi.fn(), installCanvasAddon: vi.fn(),
  launchCanvasAddon: vi.fn(), uninstallCanvasAddon: vi.fn(),
  isDesktopAddonHost: () => mocks.desktop,
}));
vi.mock("../app/lib/sidecar-bridge", () => ({
  fetchSidecarHealth: (...args) => mocks.fetchHealth(...args),
  getManagedSidecarStatus: async () => mocks.nativeStatus,
  fetchSidecarHealthInventory: async () => mocks.health,
  resetSidecarHealthCache: vi.fn(),
}));
vi.mock("../app/lib/sidecar-extra-install-client", async (original) => ({
  ...await original(),
  installSidecarExtra: (...args) => mocks.install(...args),
  prepareMusicGenModel: (...args) => mocks.prepareModel(...args),
  listInstalledSidecarExtras: async () => [...mocks.installed],
  probeSidecarExtraInstallEnv: async () => mocks.env,
  subscribeSidecarExtraInstallProgress: () => () => {},
  reportSidecarExtraInstallIfFailed: vi.fn(),
}));

import { AddonsPanel } from "../app/components/addons-panel";
import { SIDECAR_EXTRA_NPM } from "../app/lib/sidecar-extra-install-client";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.desktop = true;
  mocks.env = { mode: "writable", writable: true };
  mocks.health = null;
  mocks.nativeStatus = null;
  mocks.fetchHealth.mockImplementation(async () => mocks.health);
  mocks.installed = new Set();
  mocks.install.mockImplementation(async (id) => {
    mocks.installed.add(id);
    return { ok: true, mode: "installed", extraId: id };
  });
});
afterEach(cleanup);

async function ready() {
  render(createElement(AddonsPanel));
  const button = screen.getByTestId("addons-download-all");
  await waitFor(() => expect(button.disabled).toBe(false));
  return button;
}

describe("Sidecar Download all", () => {
  it("installs every managed extra sequentially, without duplicating derived capabilities or double clicks", async () => {
    let finishFirst;
    mocks.install.mockImplementationOnce((id) => new Promise((resolve) => {
      finishFirst = () => {
        mocks.installed.add(id);
        resolve({ ok: true, mode: "installed", extraId: id });
      };
    }));
    const button = await ready();
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(mocks.install).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("addons-download-all-status").textContent).toContain("Downloading Demucs stems");
    expect(screen.getByTestId("addons-refresh-status").disabled).toBe(true);
    expect(screen.getByTestId("addons-install-ffmpeg").disabled).toBe(true);
    await act(async () => finishFirst());
    await waitFor(() => expect(screen.getByTestId("addons-download-all-status").textContent).toBe("12 installed · 0 failed"));
    const ids = mocks.install.mock.calls.map(([id]) => id);
    expect(new Set(ids)).toEqual(new Set(Object.keys(SIDECAR_EXTRA_NPM)));
    expect(ids).toHaveLength(12);
    expect(button.disabled).toBe(true);
    expect(screen.getByRole("progressbar").value).toBe(12);
  });

  it("skips installed engines even when their voice setup is incomplete", async () => {
    mocks.installed = new Set(Object.keys(SIDECAR_EXTRA_NPM).filter((id) => !["ffmpeg", "diffsinger"].includes(id)));
    mocks.health = { capabilities: [{ id: "diffsinger", available: false, dependenciesInstalled: true,
      runtimeReady: false, install_hint: "npm run sidecar:diffsinger" }] };
    fireEvent.click(await ready());
    await waitFor(() => expect(screen.getByTestId("addons-download-all-status").textContent).toBe("1 installed · 0 failed"));
    expect(mocks.install.mock.calls).toEqual([["ffmpeg"]]);
  });

  it("shows missing or incomplete voice setup without offering another engine installation", async () => {
    mocks.installed = new Set(Object.keys(SIDECAR_EXTRA_NPM));
    mocks.health = { capabilities: [
      { id: "rvc", available: true, dependenciesInstalled: true, configured: false,
        runtimeReady: false, models: {}, install_hint: "npm run sidecar:vocal-rvc" },
      { id: "diffsinger", available: true, dependenciesInstalled: true, configured: true,
        runtimeReady: false, models: {}, install_hint: "npm run sidecar:diffsinger" },
    ] };
    render(createElement(AddonsPanel));
    await waitFor(() => expect(screen.getByTestId("addons-install-vocal-rvc").textContent).toBe("Engine installed"));
    for (const id of ["vocal-rvc", "diffsinger"]) {
      const button = screen.getByTestId(`addons-install-${id}`);
      expect(button.disabled).toBe(true);
      expect(button.textContent).toBe("Engine installed");
      expect(screen.getByTestId(`addons-cap-${id}`).textContent).toContain("Voice setup required");
      fireEvent.click(button);
    }
    expect(screen.getByTestId("addons-cap-vocal-rvc").textContent).toContain("RVC voice checkpoint");
    expect(screen.getByTestId("addons-cap-diffsinger").textContent).toContain("acoustic and vocoder checkpoints");
    expect(mocks.install).not.toHaveBeenCalled();
  });

  it("repairs missing downloadable models even when their libraries are already installed", async () => {
    mocks.installed = new Set(Object.keys(SIDECAR_EXTRA_NPM));
    const capabilities = [
      { id: "stems", available: true, runtimeReady: false, models: { htdemucs: false } },
      { id: "vision", available: true, runtimeReady: false, models: { blip: false, clip: false } },
      { id: "cover", available: true, runtimeReady: false, models: { flux: false } },
      { id: "cover-ref", available: true, runtimeReady: false, models: { flux: false } },
      { id: "generate", available: true, runtimeReady: true, models: { small: true, medium: false } },
      { id: "diffsinger", available: true, runtimeReady: false, models: {} },
      { id: "rvc", available: true, runtimeReady: false, models: {} },
    ];
    mocks.health = { capabilities };
    fireEvent.click(await ready());
    await waitFor(() => expect(screen.getByTestId("addons-download-all-status").textContent).toBe("1 installed · 0 failed"));
    expect(mocks.install.mock.calls).toEqual([["stems"]]);
  });

  it("repairs a partially cached Mel-Band addon and broadcasts its new model state", async () => {
    mocks.installed = new Set(Object.keys(SIDECAR_EXTRA_NPM));
    mocks.health = { capabilities: [{ id: "stems-melband", available: true, runtimeReady: true,
      models: { "melband-clean": true, melband: false } }] };
    const changed = vi.fn();
    window.addEventListener("aimc-sidecar-extras-changed", changed);
    try {
      const downloadAll = await ready();
      const repair = screen.getByTestId("addons-install-stems-melband");
      expect(repair.textContent).toBe("Repair models");
      expect(repair.disabled).toBe(false);
      fireEvent.click(downloadAll);
      await waitFor(() => expect(screen.getByTestId("addons-download-all-status").textContent).toBe("1 installed · 0 failed"));
      expect(mocks.install.mock.calls).toEqual([["stems-melband"]]);
      expect(changed).toHaveBeenCalledOnce();
      expect(changed.mock.calls[0][0].detail).toEqual({ repairedExtraId: "stems-melband" });
    } finally {
      window.removeEventListener("aimc-sidecar-extras-changed", changed);
    }
  });

  it("uses the same repair eligibility for individual and bulk setup", async () => {
    mocks.installed = new Set(Object.keys(SIDECAR_EXTRA_NPM));
    mocks.health = { capabilities: [
      { id: "acestep", available: true, dependenciesInstalled: true, runtimeReady: false, models: {} },
      { id: "vocal_ml", install_hint: "npm run sidecar:vocal", available: false, dependenciesInstalled: true, enabled: false, runtimeReady: false },
    ] };
    const downloadAll = await ready();
    expect(screen.getByTestId("addons-install-acestep").textContent).toBe("Repair setup");
    expect(screen.getByTestId("addons-install-vocal").disabled).toBe(false);
    fireEvent.click(downloadAll);
    await waitFor(() => expect(mocks.install).toHaveBeenCalledTimes(2));
    expect(mocks.install.mock.calls).toEqual([["acestep"], ["vocal"]]);
    await waitFor(() => expect(screen.getByTestId("addons-download-all-status").textContent).toBe("2 installed · 0 failed"));
  });

  it("links derived features to their real plugins and refreshes the health cache on demand", async () => {
    await ready();
    const dependency = screen.getByRole("link", { name: "Mel-Band RoFormer stems" });
    expect(dependency.getAttribute("href")).toBe("#studio-plugin-stems-melband");
    expect(document.getElementById("studio-plugin-stems-melband")).toBe(screen.getByTestId("addons-cap-stems-melband"));
    expect(screen.queryByTestId("addons-install-vocal-transform")).toBeNull();
    expect(screen.queryByTestId("addons-install-vocal_synth")).toBeNull();
    expect(screen.getByTestId("addons-sidecar-capabilities").textContent).toBe("0/12 ready");
    fireEvent.click(screen.getByTestId("addons-refresh-status"));
    await waitFor(() => expect(mocks.fetchHealth).toHaveBeenCalledWith({ fresh: true }));
  });

  it("does not mark tracked plugins missing when the desktop engine cannot start", async () => {
    mocks.installed.add("vocal");
    mocks.nativeStatus = { error: "Port 8723 is already in use" };
    await ready();
    expect(screen.getByTestId("addons-cap-vocal").textContent).toContain("Installed · not checked");
    expect(screen.getByTestId("addons-status-strip").textContent).toContain("Port 8723 is already in use");
  });

  it("shows a native startup error even when cached health reports an engine ready", async () => {
    mocks.health = { capabilities: [{ id: "generate", available: true, runtimeReady: true }] };
    mocks.installed.add("generate");
    mocks.nativeStatus = { ready: false, spawned: false, error: "Port 8723 is already in use" };
    await ready();
    expect(screen.getByTestId("addons-status-strip").textContent).toContain("Port 8723 is already in use");
    expect(screen.getByTestId("addons-sidecar-process").textContent).toBe("Sidecar offline");
    expect(screen.getByTestId("addons-cap-generate").textContent).toContain("Installed · not checked");
  });

  it("downloads a selected optional MusicGen model and reflects success without reinstalling its engine", async () => {
    mocks.health = { capabilities: [{
      id: "generate", available: true, runtimeReady: true, models: { "facebook/musicgen-stereo-small": true },
    }] };
    mocks.prepareModel.mockResolvedValueOnce("MusicGen stereo-medium prepared and verified");
    await ready();
    screen.getByText("Offline MusicGen models").closest("details").open = true;
    const preset = screen.getByLabelText("MusicGen preset");
    const download = screen.getByRole("button", { name: "Download model" });
    expect(download.disabled).toBe(true);
    fireEvent.change(preset, { target: { value: "stereo-medium" } });
    expect(download.disabled).toBe(false);
    fireEvent.click(download);
    await waitFor(() => expect(screen.getByText("MusicGen stereo-medium prepared and verified")).toBeTruthy());
    expect(mocks.prepareModel).toHaveBeenCalledExactlyOnceWith("stereo-medium");
    expect(download.disabled).toBe(true);
    expect(screen.getByRole("option", { name: "stereo-medium (downloaded)" })).toBeTruthy();
    expect(mocks.install).not.toHaveBeenCalled();
  });

  it("continues after returned errors and thrown errors, preserves details, and retries only missing plugins", async () => {
    mocks.installed = new Set(Object.keys(SIDECAR_EXTRA_NPM).filter((id) => !["stems", "generate", "ffmpeg"].includes(id)));
    mocks.install.mockImplementationOnce(async () => ({ ok: false, error: "Download interrupted" }))
      .mockRejectedValueOnce(new Error("Connection lost"));
    const button = await ready();
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByTestId("addons-download-all-status").textContent).toBe("1 installed · 2 failed"));
    expect(mocks.install.mock.calls).toEqual([["stems"], ["generate"], ["ffmpeg"]]);
    expect(screen.getByText("Download interrupted")).toBeTruthy();
    expect(screen.getByText("Connection lost")).toBeTruthy();
    expect(mocks.status).toHaveBeenLastCalledWith(expect.stringContaining("2 failed"), "error");
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByTestId("addons-download-all-status").textContent).toBe("2 installed · 0 failed"));
    expect(mocks.install.mock.calls.slice(3)).toEqual([["stems"], ["generate"]]);
    expect(screen.queryByText("Download interrupted")).toBeNull();
  });

  it.each(["returned", "rejected"])("opens model access after a gated %s install failure", async (mode) => {
    mocks.installed = new Set(Object.keys(SIDECAR_EXTRA_NPM).filter((id) => id !== "classify"));
    const error = "GatedRepoError: 401 Unauthorized https://huggingface.co/owner/genre-model/resolve/main/model_index.json";
    mocks.install.mockImplementationOnce(async () => {
      if (mode === "rejected") throw error;
      return { ok: false, error };
    });
    await ready();
    const details = screen.getByText("Model download access").closest("details");
    expect(details.open).toBe(false);
    fireEvent.click(screen.getByTestId("addons-install-classify"));
    await waitFor(() => expect(details.open).toBe(true));
    expect(screen.getByTestId("addons-cap-classify").textContent).toContain("connect a read token from that account");
    expect(screen.queryByText(error)).toBeNull();
  });

  it.each([
    [false, { mode: "cli-only", writable: false }],
    [true, { mode: "bundled-readonly", writable: false }],
  ])("disables bulk installation when the host cannot install (%s, %j)", async (desktop, env) => {
    mocks.desktop = desktop;
    mocks.env = env;
    render(createElement(AddonsPanel));
    await waitFor(() => expect(screen.getByTestId("addons-install-env").textContent).not.toBe("Checking…"));
    const button = screen.getByTestId("addons-download-all");
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(mocks.install).not.toHaveBeenCalled();
  });
});
