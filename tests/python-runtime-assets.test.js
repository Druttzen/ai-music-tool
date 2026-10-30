import { describe, expect, it } from "vitest";
import assets from "../scripts/python-runtime-assets.cjs";

describe("private Python release assets", () => {
  it.each([["darwin", "arm64", "aarch64-apple-darwin"], ["darwin", "x64", "x86_64-apple-darwin"], ["linux", "x64", "x86_64-unknown-linux-gnu"]])("pins %s-%s to its native distribution", (platform, arch, target) => {
    const asset = assets.assetFor(platform, arch);
    expect(asset.target).toBe(target);
    expect(asset.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(asset.url).toContain("https://github.com/astral-sh/python-build-standalone/releases/download/20250517/");
    expect(asset.name).toContain("3.12.10+20250517");
    expect(asset.name).toContain(`${target}-install_only_stripped.tar.gz`);
  });
  it("rejects unsupported targets rather than adopting system Python", () => {
    expect(() => assets.assetFor("linux", "arm64")).toThrow("No private Python runtime");
  });
});
