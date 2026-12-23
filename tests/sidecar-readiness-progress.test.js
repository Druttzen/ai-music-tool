import { afterEach, expect, it, vi } from "vitest";
import { fetchSidecarHealth, resetSidecarHealthCache, waitForSidecar } from "../app/lib/sidecar-bridge";
import { dismissProcess, getProcesses } from "../app/lib/process-status";

afterEach(() => {
  vi.unstubAllGlobals();
  resetSidecarHealthCache();
  for (const p of getProcesses()) dismissProcess(p.id);
});

it("records a readiness timeout as a failure while retaining the false return contract", async () => {
  await expect(waitForSidecar(0)).resolves.toBe(false);
  expect(getProcesses().at(-1)).toMatchObject({ label: "AI engine readiness", state: "error", pct: null });
});

it("keeps engine startup visible until a real health response arrives", async () => {
  let respond;
  vi.stubGlobal("fetch", vi.fn(() => new Promise(resolve => { respond = resolve; })));
  const ready = waitForSidecar(1000);
  await vi.waitFor(() => expect(respond).toBeTypeOf("function"));
  expect(getProcesses().at(-1)).toMatchObject({ state: "running", pct: null, phase: "Waiting for the local AI engine" });
  respond({ ok: true, json: async () => ({ owned: true }) });
  await expect(ready).resolves.toBe(true);
  expect(getProcesses().at(-1)).toMatchObject({ state: "done", pct: 100 });
});

it("reports a terminal desktop startup failure without polling a foreign listener", async () => {
  const error = "Port 8723 is already in use";
  const invoke = vi.fn(async () => ({ ready: false, spawned: false, error }));
  vi.stubGlobal("window", { __TAURI__: { core: { invoke } } });
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  await expect(waitForSidecar(120_000)).resolves.toBe(false);
  expect(invoke).toHaveBeenCalledOnce();
  expect(fetch).not.toHaveBeenCalled();
  expect(getProcesses().at(-1)).toMatchObject({ state: "error", detail: error });
});

it.each([true, false])("keeps a fresh result when a superseded request finishes later (older HTTP ok: %s)", async (ok) => {
  let respondToOld;
  const fetch = vi.fn()
    .mockImplementationOnce(() => new Promise((resolve) => { respondToOld = resolve; }))
    .mockResolvedValueOnce({ ok: true, json: async () => ({ version: "fresh" }) });
  vi.stubGlobal("fetch", fetch);
  const older = fetchSidecarHealth();
  await vi.waitFor(() => expect(respondToOld).toBeTypeOf("function"));
  await expect(fetchSidecarHealth({ fresh: true })).resolves.toMatchObject({ version: "fresh" });
  respondToOld({ ok, json: async () => ({ version: "old" }) });
  await older;
  await expect(fetchSidecarHealth()).resolves.toMatchObject({ version: "fresh" });
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("does not repopulate the health cache from a request started before a reset", async () => {
  let respondToOld;
  const fetch = vi.fn()
    .mockImplementationOnce(() => new Promise((resolve) => { respondToOld = resolve; }))
    .mockResolvedValueOnce({ ok: true, json: async () => ({ version: "after reset" }) });
  vi.stubGlobal("fetch", fetch);
  const older = fetchSidecarHealth();
  await vi.waitFor(() => expect(respondToOld).toBeTypeOf("function"));
  resetSidecarHealthCache();
  respondToOld({ ok: true, json: async () => ({ version: "before reset" }) });
  await older;
  await expect(fetchSidecarHealth()).resolves.toMatchObject({ version: "after reset" });
  expect(fetch).toHaveBeenCalledTimes(2);
});
