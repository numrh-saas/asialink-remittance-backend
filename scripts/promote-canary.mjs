import fs from "node:fs";
import path from "node:path";

const statePath = path.resolve(process.cwd(), ".ci", "deploy", "staging-state.json");
const evaluationPath = path.resolve(process.cwd(), ".ci", "deploy", "canary-evaluation.json");

if (!fs.existsSync(statePath) || !fs.existsSync(evaluationPath)) {
  console.error("Promotion failed: canary state/evaluation artifacts are missing.");
  process.exit(1);
}

const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
const evaluation = JSON.parse(fs.readFileSync(evaluationPath, "utf8"));

if (evaluation.result !== "pass") {
  console.error("Promotion failed: canary evaluation did not pass.");
  process.exit(1);
}

state.previousStableArtifact = state.stableArtifact;
state.stableArtifact = state.canaryArtifact;
state.canaryArtifact = null;
state.status = "promoted";
state.promotedAt = new Date().toISOString();

fs.writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
console.log(`Promoted canary artifact to staging stable: ${state.stableArtifact}`);
