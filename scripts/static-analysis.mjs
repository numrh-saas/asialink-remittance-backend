import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const scanRoots = ["src", "scripts", "test"];
const allowedExtensions = new Set([".js", ".mjs"]);

function collectFiles(root) {
  const rootPath = path.resolve(process.cwd(), root);
  if (!fs.existsSync(rootPath)) {
    return [];
  }

  const files = [];
  const queue = [rootPath];

  while (queue.length > 0) {
    const current = queue.pop();
    const entries = fs.readdirSync(current, { withFileTypes: true });
    for (const entry of entries) {
      const absolute = path.join(current, entry.name);
      if (entry.isDirectory()) {
        queue.push(absolute);
        continue;
      }
      if (!entry.isFile()) {
        continue;
      }
      if (allowedExtensions.has(path.extname(entry.name))) {
        files.push(absolute);
      }
    }
  }

  return files;
}

const files = scanRoots.flatMap(collectFiles);
if (files.length === 0) {
  console.error("Static analysis failed: no source files found.");
  process.exit(1);
}

let failures = 0;
for (const file of files) {
  const result = spawnSync(process.execPath, ["--check", file], {
    encoding: "utf8",
  });
  if (result.status !== 0) {
    failures += 1;
    process.stderr.write(result.stderr || `Syntax check failed for ${file}\n`);
  }
}

if (failures > 0) {
  console.error(`Static analysis failed for ${failures} file(s).`);
  process.exit(1);
}

console.log(`Static analysis passed for ${files.length} file(s).`);
