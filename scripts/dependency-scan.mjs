import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const lockfile = path.resolve(process.cwd(), "package-lock.json");
if (!fs.existsSync(lockfile)) {
  console.error("Dependency scan failed: package-lock.json is required for deterministic audit.");
  process.exit(1);
}

const result = spawnSync("npm", ["audit", "--audit-level=high", "--omit=dev"], {
  stdio: "inherit",
  env: process.env,
});

if (result.status !== 0) {
  process.exit(result.status ?? 1);
}

console.log("Dependency scan passed with audit level high.");
