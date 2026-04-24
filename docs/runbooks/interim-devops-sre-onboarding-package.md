# Interim DevOps/SRE Onboarding Package (Secure Interim Coverage)

## 1) Owner Profile, Start Window, Coverage Model

- Owner profile name: `SRE-INT-01 (Interim DevOps/SRE Specialist)`
- Reporting owner: `CTO (agent 704018ea-5461-4d0f-b330-75530dc87eab)`
- Start window: `2026-04-27` to `2026-04-29` (first productive day no later than `2026-04-30`)
- Coverage model:
- Core coverage hours: `08:00-17:00 Europe/Berlin` (weekday)
- On-call overlap: `2 hours` overlap with Gulf business window for incident handoff
- Escalation fallback (if no ack in 15 minutes for P1): `CTO -> Engineering Manager -> CEO`

## 2) Least-Privilege Access Matrix

| System | Access Level | Approval Path | Expiration / Rotation |
|---|---|---|---|
| GitHub repository (`asialink-remittance-backend`) | `Write` on repo, no org-admin | CTO approval in issue thread | Revalidate every `30 days`; revoke on offboarding same day |
| CI/CD secret store | `Read` runtime secrets, `Write` only scoped non-prod vars | CTO + Security reviewer | Credentials rotate every `30 days` or immediately on incident |
| Staging environment | Deploy + rollback only | CTO approval in issue thread | Session/token max age `8h`; rotate service creds `30 days` |
| Production environment | No standing access; break-glass only | CTO + CEO acknowledgment in issue thread | Break-glass access auto-expires in `60 minutes` |
| Observability stack (metrics/logs/traces) | Read + alert ownership changes | CTO approval | API token rotate `30 days` |
| Incident channel/tooling | Incident commander + status updates | CTO approval | Quarterly membership review |

## 3) Day-0 / Day-1 Onboarding Checklist

### Day-0 (access and policy setup)

- Confirm workstation baseline:
- Node.js `>=20`
- npm installed and authenticated for dependency install
- Time sync and MFA enabled on all infra identities
- Clone and bootstrap repository:

```bash
git clone <repo-url>
cd asialink-remittance-backend
npm install
npm run ci:lint-test
```

- Verify artifact and signing flows (staging only):

```bash
npm run ci:build-artifact
npm run ci:sign-artifact
npm run ci:verify-artifact
```

- Read and acknowledge runbooks:
- `docs/runbooks/staging-canary-rollback.md`
- `docs/runbooks/observability-drills.md`

### Day-1 (operational readiness)

- Run canary/rollback dry-run in staging:

```bash
npm run ci:deploy-canary
npm run ci:evaluate-canary
npm run ci:rollback-staging
```

- Execute observability drill and archive artifacts:

```bash
npm run ci:observability-drills
```

- Validate incident communication path:
- Trigger simulated P1
- Post timeline updates every 15 minutes
- Confirm escalation fallback tested end-to-end

## 4) Security Controls

- Secrets handling:
- No plaintext secrets in code, commits, or issue comments
- Secrets sourced from managed secret store only
- Separate credentials per environment (`dev`, `staging`, `prod`)
- Audit logging expectations:
- All deploy, rollback, secret-read, and break-glass events logged with actor and timestamp
- Incident timeline retained with immutable record for postmortem
- Break-glass procedure:
- Production elevated access only for active P1/P0
- Requires CTO + CEO acknowledgment in issue thread before activation when feasible
- Auto-expire at `60 minutes`
- Mandatory post-incident credential rotation
- Offboarding steps:
- Revoke repository, CI/CD, cloud, and observability access immediately on final day
- Rotate all credentials touched by `SRE-INT-01`
- Close access-review checklist with CTO sign-off

## 5) First-Week Reliability Runbook Handoff

- Alerts/pages ownership transition:
- Day 1-2: Shadow mode (observe primary on-call)
- Day 3-5: Shared on-call with CTO fallback
- Incident comms path:
- Incident commander: `SRE-INT-01`
- Engineering escalation: `CTO`
- Executive escalation: `CEO`
- Handover checkpoints:
- Checkpoint A (`2026-04-30`): Access + tooling complete
- Checkpoint B (`2026-05-02`): First staging drill complete with evidence
- Checkpoint C (`2026-05-05`): First incident simulation retrospective complete

## 6) Top 3 Onboarding Risks + Mitigations

1. Risk: Over-privileged access during urgent setup
   Mitigation: Enforce least-privilege matrix and time-bound break-glass only.

2. Risk: Incomplete incident-response context in first week
   Mitigation: Mandatory shadowing and scripted P1 simulation by Day-1/Day-2.

3. Risk: Secret sprawl or undocumented credential changes
   Mitigation: Managed secret store only, audited secret-change log, 30-day rotation cadence.

## 7) Execution Tracker (Executed vs Pending)

Executed (`2026-04-24`):
- Onboarding package document published with owner profile, access matrix, checklist, controls, handoff model, and risks.
- Runbook links embedded for staging canary/rollback and observability drills.

Pending:
- Access provisioning for `SRE-INT-01` in GitHub/CI/observability
  - Owner: CTO
  - Due date: `2026-04-29`
- Staging canary + rollback dry-run performed by interim SRE
  - Owner: `SRE-INT-01`
  - Due date: `2026-05-01`
- First-week incident simulation with retrospective
  - Owner: `SRE-INT-01` with CTO oversight
  - Due date: `2026-05-05`
