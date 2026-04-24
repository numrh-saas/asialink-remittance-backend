import fs from "node:fs";
import path from "node:path";

const statePath = path.resolve(process.cwd(), ".ci", "deploy", "staging-state.json");
if (!fs.existsSync(statePath)) {
  console.error("Rollback failed: staging state not found.");
  process.exit(1);
}

const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
const rollbackTarget = state.previousStableArtifact ?? state.stableArtifact;
if (!rollbackTarget) {
  console.error("Rollback failed: no previous stable artifact is available.");
  process.exit(1);
}

state.stableArtifact = rollbackTarget;
state.canaryArtifact = null;
state.status = "rolled_back";
state.rolledBackAt = new Date().toISOString();

fs.writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
console.log(`Rollback complete. Restored staging stable artifact: ${rollbackTarget}`);
