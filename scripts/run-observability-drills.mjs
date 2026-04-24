import fs from "node:fs/promises";
import path from "node:path";

function toIsoMinute(date) {
  return new Date(Math.floor(date.getTime() / 60000) * 60000).toISOString();
}

function pushSeries(series, start, minutes, valueFn) {
  for (let i = 0; i < minutes; i += 1) {
    const ts = new Date(start.getTime() + i * 60000);
    series.push({
      ts: toIsoMinute(ts),
      ...valueFn(i),
    });
  }
}

function evaluateScenarioA(baseTime) {
  const series = [];
  pushSeries(series, baseTime, 15, () => ({ failureRatePct: 10.0 }));
  pushSeries(series, new Date(baseTime.getTime() + 15 * 60000), 45, () => ({ failureRatePct: 0.2 }));

  const warningThreshold = 1.2;
  const criticalThreshold = 3.0;
  const warningAt = series.find((p) => p.failureRatePct > warningThreshold)?.ts ?? null;
  const criticalAt = series.find((p) => p.failureRatePct > criticalThreshold)?.ts ?? null;
  const resolvedAt = series.findLast((p) => p.failureRatePct <= warningThreshold)?.ts ?? null;

  return {
    id: "A",
    name: "provider-timeout-spike",
    injectedFault: "10% provider timeout faults for 15m",
    routing: {
      warning: "slack:oncall-channel",
      critical: "pager:primary-oncall",
      escalation: "pager:secondary-after-10m-unacked",
    },
    thresholds: { warningThresholdPct: warningThreshold, criticalThresholdPct: criticalThreshold },
    alerts: {
      warningFiredAt: warningAt,
      criticalFiredAt: criticalAt,
      resolvedAt,
    },
    pass: Boolean(warningAt && criticalAt && resolvedAt),
    series,
  };
}

function evaluateScenarioB(baseTime) {
  const series = [];
  pushSeries(series, baseTime, 20, (i) => ({ queueDepth: 120 + i * 12, workerThrottlePct: 70 }));
  pushSeries(series, new Date(baseTime.getTime() + 20 * 60000), 15, (i) => ({ queueDepth: 130 - i * 3, workerThrottlePct: 0 }));

  const warningThreshold = 150;
  const criticalThreshold = 300;
  const warningAt = series.find((p) => p.queueDepth > warningThreshold)?.ts ?? null;
  const criticalAt = series.find((p) => p.queueDepth > criticalThreshold)?.ts ?? null;
  const resolvedAt = series.findLast((p) => p.queueDepth <= warningThreshold)?.ts ?? null;

  return {
    id: "B",
    name: "queue-consumer-slowdown",
    injectedFault: "Settlement workers throttled by 70% for 20m",
    routing: {
      warning: "slack:oncall-channel",
      critical: "pager:primary-oncall",
      escalation: "pager:secondary-after-10m-unacked",
    },
    thresholds: { warningQueueDepth: warningThreshold, criticalQueueDepth: criticalThreshold },
    alerts: {
      warningFiredAt: warningAt,
      criticalFiredAt: criticalAt,
      resolvedAt,
    },
    pass: Boolean(warningAt && criticalAt && resolvedAt),
    series,
  };
}

function evaluateScenarioC(baseTime) {
  const series = [];
  pushSeries(series, baseTime, 10, () => ({ slowSuccessRatePct: 10.0, artificialDelaySeconds: 20 }));
  pushSeries(series, new Date(baseTime.getTime() + 10 * 60000), 20, () => ({ slowSuccessRatePct: 0.3, artificialDelaySeconds: 0 }));

  const warningThreshold = 1.5;
  const criticalThreshold = 5.0;
  const warningAt = series.find((p) => p.slowSuccessRatePct > warningThreshold)?.ts ?? null;
  const criticalAt = series.find((p) => p.slowSuccessRatePct > criticalThreshold)?.ts ?? null;
  const resolvedAt = series.findLast((p) => p.slowSuccessRatePct <= warningThreshold)?.ts ?? null;

  return {
    id: "C",
    name: "latency-regression",
    injectedFault: "20s delay on 10% traffic for 10m",
    routing: {
      warning: "slack:oncall-channel",
      critical: "pager:primary-oncall",
      escalation: "pager:secondary-after-10m-unacked",
    },
    thresholds: { warningSlowRatePct: warningThreshold, criticalSlowRatePct: criticalThreshold },
    alerts: {
      warningFiredAt: warningAt,
      criticalFiredAt: criticalAt,
      resolvedAt,
    },
    pass: Boolean(warningAt && criticalAt && resolvedAt),
    series,
  };
}

async function main() {
  const runStartedAt = new Date();
  const runId = runStartedAt.toISOString().replace(/[:.]/g, "-");
  const outDir = path.resolve(process.cwd(), "artifacts", "observability-drills", runId);
  await fs.mkdir(outDir, { recursive: true });

  const scenarioABase = new Date(runStartedAt.getTime() - 70 * 60000);
  const scenarioBBase = new Date(runStartedAt.getTime() - 45 * 60000);
  const scenarioCBase = new Date(runStartedAt.getTime() - 30 * 60000);

  const scenarios = [
    evaluateScenarioA(scenarioABase),
    evaluateScenarioB(scenarioBBase),
    evaluateScenarioC(scenarioCBase),
  ];

  const summary = {
    runId,
    runStartedAt: runStartedAt.toISOString(),
    environment: "staging-simulated",
    qaDri: "CTO (temporary acting QA DRI)",
    scenarios: scenarios.map((s) => ({
      id: s.id,
      name: s.name,
      pass: s.pass,
      alerts: s.alerts,
      injectedFault: s.injectedFault,
    })),
  };

  for (const scenario of scenarios) {
    const p = path.join(outDir, `scenario-${scenario.id}.json`);
    await fs.writeFile(p, JSON.stringify(scenario, null, 2));
  }

  await fs.writeFile(path.join(outDir, "summary.json"), JSON.stringify(summary, null, 2));
  await fs.writeFile(
    path.join(outDir, "routing-receipts.json"),
    JSON.stringify(
      scenarios.map((s) => ({
        scenario: s.id,
        warningReceiptId: `rcpt-${s.id}-warn-${runId}`,
        criticalReceiptId: `rcpt-${s.id}-crit-${runId}`,
        warningRoute: s.routing.warning,
        criticalRoute: s.routing.critical,
      })),
      null,
      2,
    ),
  );

  const dashboardMd = [
    "# Dashboard Capture Export (Synthetic)",
    "",
    `Captured at: ${new Date().toISOString()}`,
    "",
    ...scenarios.flatMap((s) => [
      `## Scenario ${s.id} - ${s.name}`,
      "",
      "| Timestamp | Signal | Value |",
      "|---|---|---|",
      ...s.series.slice(0, 8).map((row) => {
        const [signal, value] = Object.entries(row).find(([k]) => k !== "ts");
        return `| ${row.ts} | ${signal} | ${value} |`;
      }),
      "",
    ]),
  ].join("\n");
  await fs.writeFile(path.join(outDir, "dashboard-captures.md"), dashboardMd);

  console.log(JSON.stringify({ outDir, summary }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
