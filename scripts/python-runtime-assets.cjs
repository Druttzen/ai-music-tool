/** Pinned, app-owned CPython for the supported macOS/Linux release targets. */
const RELEASE = "20250517";
const PYTHON_VERSION = "3.12.10";
const TARGETS = {
  "darwin-arm64": { target: "aarch64-apple-darwin", sha256: "c07581d02ba192ac56bb5d84b8c6ced909fbd8dfed9f9a79ed8f2730fba8303e" },
  "darwin-x64": { target: "x86_64-apple-darwin", sha256: "1ba64c9307d3e6ba6ced6cb317987ba0c671d5c9bd78f58cc19015dd107ffc32" },
  "linux-x64": { target: "x86_64-unknown-linux-gnu", sha256: "0356bd1db292781a20e011d789f0c41ea5ec04731c8236c8185b53a54faf2871" },
};
function assetFor(platform, arch) {
  const spec = TARGETS[`${platform}-${arch}`];
  if (!spec) throw new Error(`No private Python runtime for ${platform}-${arch}`);
  const name = `cpython-${PYTHON_VERSION}+${RELEASE}-${spec.target}-install_only_stripped.tar.gz`;
  return { ...spec, name, version: `${PYTHON_VERSION}+${RELEASE}`, url: `https://github.com/astral-sh/python-build-standalone/releases/download/${RELEASE}/${encodeURIComponent(name)}` };
}
module.exports = { assetFor, PYTHON_VERSION, RELEASE };
