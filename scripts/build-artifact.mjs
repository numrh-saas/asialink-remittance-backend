import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";

const outputDir = path.resolve(process.cwd(), ".ci", "artifacts");
fs.mkdirSync(outputDir, { recursive: true });

const revision = process.env.GITHUB_SHA?.slice(0, 12) ?? "local";
const artifactName = `asialink-backend-${revision}.tgz`;
const artifactPath = path.join(outputDir, artifactName);

const tarResult = spawnSync("tar", ["-czf", artifactPath, "README.md", "package.json", "src", "scripts", "test"], {
  stdio: "inherit",
});

if (tarResult.status !== 0) {
  process.exit(tarResult.status ?? 1);
}

const artifact = fs.readFileSync(artifactPath);
const sha256 = crypto.createHash("sha256").update(artifact).digest("hex");

const manifest = {
  artifactName,
  artifactPath,
  sha256,
  createdAt: new Date().toISOString(),
};

const manifestPath = path.join(outputDir, "manifest.json");
fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

console.log(`Built artifact: ${artifactPath}`);
console.log(`SHA256: ${sha256}`);
console.log(`Manifest: ${manifestPath}`);
