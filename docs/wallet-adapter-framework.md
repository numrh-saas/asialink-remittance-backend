# Wallet Adapter Framework (ASI-7)

## Implemented scope

- Standard adapter capabilities:
  - `quote`
  - `kyc_check`
  - `payout`
  - `webhook_signature_verify`
- Integrated providers (top 6 corridors/providers in this iteration):
  - `gcash` (`USD->PHP`)
  - `paymaya` (`USD->PHP`)
  - `bkash` (`USD->BDT`)
  - `nagad` (`USD->BDT`)
  - `easypaisa` (`USD->PKR`)
  - `ovo` (`USD->IDR`)
- In-memory provider credential vault:
  - api key and webhook secret per provider
  - credential metadata endpoint available via `GET /wallet-adapters`
- Corridor-level fallback routing:
  - `USD->PHP`: `gcash`, then `paymaya`
  - `USD->BDT`: `bkash`, then `nagad`
  - `USD->PKR`: `easypaisa`
  - `USD->IDR`: `ovo`

## Normalized error taxonomy

| Code | Category | Retryable |
| --- | --- | --- |
| `provider_unavailable` | `provider` | yes |
| `provider_timeout` | `provider` | yes |
| `invalid_recipient` | `validation` | no |
| `kyc_required` | `compliance` | no |
| `auth_failed` | `auth` | no |
| `payout_rejected` | `provider` | no |
| `signature_invalid` | `security` | no |
| `provider_not_configured` | `configuration` | no |
| `no_provider_for_corridor` | `routing` | no |
| `unknown_provider_error` | `unknown` | no |

## Retry strategy

- Retry on fallback provider only for retryable errors (`provider_unavailable`, `provider_timeout`).
- Stop fallback chain immediately for non-retryable outcomes (`kyc_required`, `payout_rejected`, etc.).
- Persist payout attempt trail on transfer records (`payoutAttempts`) for audit/reconciliation.

## API surface added

- `GET /wallet-adapters`
- `POST /wallet-adapters/credentials`
- `POST /wallet-adapters/quote`
- `POST /wallet-adapters/kyc-check`
- `POST /wallet-adapters/webhook/verify`
