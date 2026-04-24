# AsiaLink Remittance Backend

Baseline backend repository/workspace for ASI remittance implementation.

## Bootstrap

1. Verify Node.js 20+ is installed.
2. Install dependencies: `npm install`
3. Run tests: `npm test`
4. Run baseline build check: `npm run build`
5. Start local HTTP server: `npm start`

## CI/CD Baseline Commands

- Merge gates: `npm run ci:lint-test`, `npm run ci:static-analysis`, `npm run ci:dependency-scan`
- Artifact flow: `npm run ci:build-artifact`, `npm run ci:sign-artifact`, `npm run ci:verify-artifact`
- Staging canary flow: `npm run ci:deploy-canary`, `npm run ci:evaluate-canary`, `npm run ci:promote-canary`
- Rollback: `npm run ci:rollback-staging`
- Observability drills: `npm run ci:observability-drills`

Runbooks:
- `docs/runbooks/staging-canary-rollback.md`
- `docs/runbooks/observability-drills.md`

Operations:
- `docs/ops/interim-devops-week1.md`

## Current scope

- Transfer quote locking API (`POST /quotes/lock`)
- Transfer API with idempotent initiation/status/cancel:
  - `POST /transfers` (`Idempotency-Key` required)
  - `GET /transfers/:transferId`
  - `POST /transfers/:transferId/cancel`
  - `POST /transfers/:transferId/payout-ready`
- Wallet adapter framework:
  - `GET /wallet-adapters`
  - `POST /wallet-adapters/credentials`
  - `POST /wallet-adapters/quote`
  - `POST /wallet-adapters/kyc-check`
  - `POST /wallet-adapters/webhook/verify`
- Corridor payout success dashboard seed (from adapter routing outcomes):
  - `GET /dashboard/payout-success/corridors`
- Immutable double-entry ledger and reconciliation:
  - `GET /ledger/entries/:transferId`
  - `GET /ledger/entry/:ledgerEntryId`
  - `GET /reconciliation/:transferId`
- Outbox/event traceability:
  - `GET /transfers/:transferId/trace`

Wallet adapter error taxonomy + retry policy documentation: `docs/wallet-adapter-framework.md`
