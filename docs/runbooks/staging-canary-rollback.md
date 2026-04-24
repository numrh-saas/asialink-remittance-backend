# Staging Canary And Rollback Runbook

## Preconditions
- CI quality/security gates passed.
- Artifact is signed (`npm run ci:sign-artifact`) and verified (`npm run ci:verify-artifact`).
- Previous stable release metadata exists in `.ci/deploy/staging-state.json`.

## Canary Deployment
1. Deploy canary: `npm run ci:deploy-canary`
2. Evaluate canary health: `npm run ci:evaluate-canary`
3. Promote when healthy: `npm run ci:promote-canary`

## Automated Failure Thresholds
- Error rate > 2x baseline.
- P95 latency > 30% above baseline.
- Queue growth > 100 units during canary window.

When any threshold fails, the workflow treats canary as failed.

## Rollback Procedure
1. Trigger rollback automation: `npm run ci:rollback-staging`
2. Confirm `.ci/deploy/staging-state.json` shows `status=rolled_back`.
3. Confirm `stableArtifact` points to previous known-good artifact.
4. Attach canary-evaluation and rollback state artifacts to issue evidence.

## Simulation Commands
- Force fail canary: `CANARY_FORCE_FAIL=1 npm run ci:evaluate-canary`
- Recovery flow:
  - `npm run ci:rollback-staging`
  - rerun candidate once incident reason is addressed.
