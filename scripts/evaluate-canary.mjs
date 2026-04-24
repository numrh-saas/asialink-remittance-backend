import fs from "node:fs";
import path from "node:path";

const statePath = path.resolve(process.cwd(), ".ci", "deploy", "staging-state.json");
if (!fs.existsSync(statePath)) {
  console.error("Canary evaluation failed: staging state not found.");
  process.exit(1);
}

const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
const baselineErrorRate = Number(process.env.BASELINE_ERROR_RATE ?? 0.01);
const canaryErrorRate = Number(process.env.CANARY_ERROR_RATE ?? 0.01);
const baselineP95Ms = Number(process.env.BASELINE_P95_MS ?? 300);
const canaryP95Ms = Number(process.env.CANARY_P95_MS ?? 300);
const queueGrowth = Number(process.env.CANARY_QUEUE_GROWTH ?? 0);
const forceFail = process.env.CANARY_FORCE_FAIL === "1";

let failureReason = null;
if (forceFail) {
  failureReason = "forced_failure";
} else if (canaryErrorRate > baselineErrorRate * 2) {
  failureReason = "error_rate_regression";
} else if (canaryP95Ms > baselineP95Ms * 1.3) {
  failureReason = "latency_regression";
} else if (queueGrowth > 100) {
  failureReason = "queue_depth_growth";
}

const resultPath = path.resolve(process.cwd(), ".ci", "deploy", "canary-evaluation.json");
const evaluation = {
  evaluatedAt: new Date().toISOString(),
  baselineErrorRate,
  canaryErrorRate,
  baselineP95Ms,
  canaryP95Ms,
  queueGrowth,
  result: failureReason ? "fail" : "pass",
  failureReason,
};
fs.writeFileSync(resultPath, `${JSON.stringify(evaluation, null, 2)}\n`);

if (failureReason) {
  console.error(`Canary evaluation failed: ${failureReason}`);
  process.exit(1);
}

state.status = "canary_approved";
state.evaluatedAt = new Date().toISOString();
fs.writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
console.log("Canary evaluation passed.");
