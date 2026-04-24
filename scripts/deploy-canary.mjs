import fs from "node:fs";
import path from "node:path";

const manifestPath = path.resolve(process.cwd(), ".ci", "artifacts", "manifest.json");
if (!fs.existsSync(manifestPath)) {
  console.error("Canary deploy failed: manifest not found. Build artifact first.");
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const deployDir = path.resolve(process.cwd(), ".ci", "deploy");
const statePath = path.join(deployDir, "staging-state.json");
fs.mkdirSync(deployDir, { recursive: true });

const previousState = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, "utf8")) : null;
const previousStableArtifact = previousState?.stableArtifact ?? null;
const stableArtifact = previousStableArtifact ?? manifest.artifactName;

const state = {
  environment: "staging",
  stableArtifact,
  previousStableArtifact,
  canaryArtifact: manifest.artifactName,
  canaryPercent: Number(process.env.CANARY_PERCENT ?? 10),
  startedAt: new Date().toISOString(),
  status: "canary_running",
};

fs.writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
console.log(`Canary deployed: ${manifest.artifactName} at ${state.canaryPercent}%`);
