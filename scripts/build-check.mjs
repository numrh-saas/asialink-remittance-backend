import fs from "node:fs";
import path from "node:path";

const requiredFiles = [
  "src/server.js",
  "src/routes/index.js",
  "src/domain/quote.js",
  "src/domain/ledger.js",
  "src/domain/outbox.js",
  "src/domain/remittance.js",
  "test/quote.test.js",
  "test/ledger.test.js",
  "test/transfer-api.test.js",
];

const missing = requiredFiles.filter((relativePath) => !fs.existsSync(path.resolve(process.cwd(), relativePath)));

if (missing.length > 0) {
  console.error("Build check failed. Missing required files:");
  for (const file of missing) {
    console.error(`- ${file}`);
  }
  process.exit(1);
}

console.log("Build check passed.");
