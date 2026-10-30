/** Build resources for an installed app; the end user's PATH Python is never used. */
const crypto = require("node:crypto");
const fs = require("node:fs");
const https = require("node:https");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { assetFor } = require("./python-runtime-assets.cjs");

function sha256(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }
function download(url, destination, redirects = 0) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, response => {
      if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location && redirects < 8) {
        response.resume();
        download(new URL(response.headers.location, url).href, destination, redirects + 1).then(resolve, reject);
        return;
      }
      if (response.statusCode !== 200) { response.resume(); reject(new Error(`Runtime download HTTP ${response.statusCode}`)); return; }
      const file = fs.createWriteStream(destination);
      response.on("error", reject);
      file.on("error", reject);
      file.on("finish", () => file.close(resolve));
      response.pipe(file);
    });
    request.on("error", reject);
    request.setTimeout(120000, () => request.destroy(new Error("Runtime download timed out")));
  });
}

async function main() {
  const root = path.resolve(__dirname, "..");
  const asset = assetFor(process.platform, process.arch);
  const cache = path.join(root, "build", "python-runtime");
  const destination = path.join(root, "src-tauri", "resources", "python-embed");
  fs.mkdirSync(cache, { recursive: true });
  fs.mkdirSync(destination, { recursive: true });
  const archive = path.join(cache, asset.name);
  if (!fs.existsSync(archive) || sha256(archive) !== asset.sha256) {
    const partial = `${archive}.partial`;
    try {
      await download(asset.url, partial);
      if (sha256(partial) !== asset.sha256) throw new Error("Private Python archive SHA-256 differs from its pin");
      fs.renameSync(partial, archive);
    } finally { fs.rmSync(partial, { force: true }); }
  }
  const zip = path.join(destination, "python-runtime.zip");
  const partial = `${zip}.partial`;
  const buildPython = process.env.AIMC_BUILD_PYTHON || "python3";
  const result = spawnSync(buildPython, [path.join(__dirname, "repack-python-runtime.py"), archive, partial], { stdio: "inherit" });
  if (result.status !== 0) throw new Error("Could not prepare the app-owned Python runtime ZIP");
  fs.renameSync(partial, zip);
  fs.writeFileSync(path.join(destination, "manifest.json"), `${JSON.stringify({ owner: "com.djmad.aimusiccreator.studio", pythonVersion: asset.version, platform: process.platform, arch: process.arch, sourceUrl: asset.url, sourceSha256: asset.sha256, zip: "python-runtime.zip", zipSha256: sha256(zip) }, null, 2)}\n`);
  console.log(`Private CPython ${asset.version} prepared for ${process.platform}-${process.arch}`);
}
module.exports = { main };
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
