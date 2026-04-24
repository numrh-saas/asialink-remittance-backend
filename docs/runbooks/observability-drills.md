# Observability Drills Runbook

## Purpose
- Validate that warning/critical alert thresholds fire and resolve for week-1 fault scenarios.
- Produce durable evidence artifacts for engineering and QA review.

## Trigger Modes
- Manual: run the `Observability Drills` workflow with `workflow_dispatch`.
- Scheduled: every Monday at 07:00 UTC via workflow cron.
- Local simulation: `npm run ci:observability-drills`.

## Scenarios
1. Provider timeout spike (`A`)
2. Queue consumer slowdown (`B`)
3. Latency regression (`C`)

Each scenario should emit warning and critical receipts and resolve after recovery.

## Evidence Checklist
- `artifacts/observability-drills/<run-id>/summary.json`
- `artifacts/observability-drills/<run-id>/routing-receipts.json`
- `artifacts/observability-drills/<run-id>/scenario-A.json`
- `artifacts/observability-drills/<run-id>/scenario-B.json`
- `artifacts/observability-drills/<run-id>/scenario-C.json`
- `artifacts/observability-drills/<run-id>/dashboard-captures.md`

If any scenario has `pass=false`, treat the drill as failed and open a remediation issue before the next scheduled run.
