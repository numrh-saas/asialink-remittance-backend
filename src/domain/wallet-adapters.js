import crypto from "node:crypto";
import { getProviderCredentials } from "./provider-vault.js";

const RETRYABLE_ERROR_CODES = new Set(["provider_unavailable", "provider_timeout"]);

const providerSimulationRules = {
  failKeyword: "fail-",
  rejectKeyword: "reject-",
  kycKeyword: "kyc-block",
};

function normalizeCorridor(sourceCurrency, destinationCurrency) {
  return `${String(sourceCurrency).toUpperCase()}->${String(destinationCurrency).toUpperCase()}`;
}

function freeze(value) {
  return Object.freeze(value);
}

export const WALLET_ERROR_TAXONOMY = freeze({
  provider_unavailable: { retryable: true, category: "provider" },
  provider_timeout: { retryable: true, category: "provider" },
  invalid_recipient: { retryable: false, category: "validation" },
  kyc_required: { retryable: false, category: "compliance" },
  auth_failed: { retryable: false, category: "auth" },
  payout_rejected: { retryable: false, category: "provider" },
  signature_invalid: { retryable: false, category: "security" },
  provider_not_configured: { retryable: false, category: "configuration" },
  no_provider_for_corridor: { retryable: false, category: "routing" },
  unknown_provider_error: { retryable: false, category: "unknown" },
});

function normalizeProviderError(errorCode) {
  const code = String(errorCode ?? "unknown_provider_error");
  const mapped = WALLET_ERROR_TAXONOMY[code] ?? WALLET_ERROR_TAXONOMY.unknown_provider_error;
  return freeze({
    code,
    retryable: mapped.retryable,
    category: mapped.category,
  });
}

function hasProviderFailureHint(providerId, recipientId, keyword) {
  return String(recipientId).toLowerCase().includes(`${keyword}${String(providerId).toLowerCase()}`);
}

function buildMockProvider(providerId, corridors) {
  const frozenCorridors = freeze([...corridors]);

  return freeze({
    providerId,
    corridors: frozenCorridors,
    quote(input) {
      return {
        ok: true,
        value: freeze({
          providerId,
          corridor: normalizeCorridor(input.sourceCurrency, input.destinationCurrency),
          destinationAmount: Number(input.destinationAmount),
          feeAmount: Number((Number(input.destinationAmount) * 0.01).toFixed(2)),
          quoteExpiresAt: new Date(Date.now() + 60_000).toISOString(),
        }),
      };
    },
    checkKyc(input) {
      const recipientId = String(input.recipientId ?? "");
      if (recipientId.toLowerCase().includes(providerSimulationRules.kycKeyword)) {
        return { ok: false, error: normalizeProviderError("kyc_required") };
      }
      return {
        ok: true,
        value: freeze({ providerId, status: "clear" }),
      };
    },
    createPayout(input) {
      const creds = getProviderCredentials(providerId);
      if (!creds) {
        return { ok: false, error: normalizeProviderError("provider_not_configured") };
      }

      const recipientId = String(input.recipientId ?? "").toLowerCase();
      if (hasProviderFailureHint(providerId, recipientId, providerSimulationRules.failKeyword)) {
        return { ok: false, error: normalizeProviderError("provider_unavailable") };
      }
      if (hasProviderFailureHint(providerId, recipientId, providerSimulationRules.rejectKeyword)) {
        return { ok: false, error: normalizeProviderError("payout_rejected") };
      }

      return {
        ok: true,
        value: freeze({
          providerId,
          providerPayoutId: `${providerId}-${crypto.randomUUID()}`,
          status: "submitted",
          submittedAt: new Date().toISOString(),
        }),
      };
    },
    verifyWebhookSignature(input) {
      const signature = String(input.signature ?? "");
      const secret = getProviderCredentials(providerId)?.webhookSecret;
      if (!secret || !signature) {
        return { ok: false, error: normalizeProviderError("signature_invalid") };
      }

      const payloadText = JSON.stringify(input.payload ?? {});
      const expected = crypto.createHmac("sha256", secret).update(payloadText).digest("hex");
      if (signature !== expected) {
        return { ok: false, error: normalizeProviderError("signature_invalid") };
      }

      return { ok: true, value: freeze({ providerId, valid: true }) };
    },
  });
}

const adaptersById = new Map();
const corridorFallbackPolicy = new Map();

function registerAdapter(adapter) {
  adaptersById.set(adapter.providerId, adapter);
}

function registerDefaultAdapters() {
  const defaults = [
    buildMockProvider("gcash", ["USD->PHP"]),
    buildMockProvider("paymaya", ["USD->PHP"]),
    buildMockProvider("bkash", ["USD->BDT"]),
    buildMockProvider("nagad", ["USD->BDT"]),
    buildMockProvider("easypaisa", ["USD->PKR"]),
    buildMockProvider("ovo", ["USD->IDR"]),
  ];
  for (const adapter of defaults) {
    registerAdapter(adapter);
  }

  corridorFallbackPolicy.set("USD->PHP", freeze(["gcash", "paymaya"]));
  corridorFallbackPolicy.set("USD->BDT", freeze(["bkash", "nagad"]));
  corridorFallbackPolicy.set("USD->PKR", freeze(["easypaisa"]));
  corridorFallbackPolicy.set("USD->IDR", freeze(["ovo"]));
}

registerDefaultAdapters();

export function listWalletAdapters() {
  return [...adaptersById.values()].map((adapter) => ({
    providerId: adapter.providerId,
    corridors: [...adapter.corridors],
    capabilities: ["quote", "kyc_check", "payout", "webhook_signature_verify"],
  }));
}

export function getFallbackProvidersForCorridor(sourceCurrency, destinationCurrency) {
  const corridor = normalizeCorridor(sourceCurrency, destinationCurrency);
  return [...(corridorFallbackPolicy.get(corridor) ?? [])];
}

export function requestWalletQuote(input) {
  const providers = getFallbackProvidersForCorridor(input.sourceCurrency, input.destinationCurrency);
  if (providers.length === 0) {
    return { ok: false, error: normalizeProviderError("no_provider_for_corridor") };
  }
  const adapter = adaptersById.get(providers[0]);
  return adapter.quote(input);
}

export function requestKycCheck(input) {
  const providers = getFallbackProvidersForCorridor(input.sourceCurrency, input.destinationCurrency);
  if (providers.length === 0) {
    return { ok: false, error: normalizeProviderError("no_provider_for_corridor") };
  }

  for (const providerId of providers) {
    const adapter = adaptersById.get(providerId);
    const kyc = adapter.checkKyc(input);
    if (kyc.ok) {
      return kyc;
    }
    if (!kyc.error.retryable) {
      return kyc;
    }
  }

  return { ok: false, error: normalizeProviderError("provider_unavailable") };
}

export function verifyProviderWebhookSignature(input) {
  const providerId = String(input.providerId ?? "").trim();
  const adapter = adaptersById.get(providerId);
  if (!adapter) {
    return { ok: false, error: normalizeProviderError("provider_not_configured") };
  }
  return adapter.verifyWebhookSignature(input);
}

export function executePayoutWithFallback(input) {
  const corridor = normalizeCorridor(input.sourceCurrency, input.destinationCurrency);
  const providers = corridorFallbackPolicy.get(corridor);
  if (!providers || providers.length === 0) {
    return { ok: false, error: normalizeProviderError("no_provider_for_corridor"), attempts: [] };
  }

  const attempts = [];
  for (const providerId of providers) {
    const adapter = adaptersById.get(providerId);
    const payout = adapter.createPayout(input);
    if (payout.ok) {
      attempts.push(freeze({ providerId, status: "success" }));
      return {
        ok: true,
        value: freeze({
          ...payout.value,
          corridor,
          attempts,
        }),
      };
    }

    attempts.push(freeze({
      providerId,
      status: "failed",
      error: payout.error,
    }));

    if (!RETRYABLE_ERROR_CODES.has(payout.error.code)) {
      return {
        ok: false,
        error: payout.error,
        attempts,
      };
    }
  }

  return {
    ok: false,
    error: normalizeProviderError("provider_unavailable"),
    attempts,
  };
}

export function clearWalletAdaptersForTest() {
  adaptersById.clear();
  corridorFallbackPolicy.clear();
  registerDefaultAdapters();
}
