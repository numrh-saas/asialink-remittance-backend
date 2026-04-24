import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  clearWalletAdaptersForTest,
  executePayoutWithFallback,
  listWalletAdapters,
  verifyProviderWebhookSignature,
} from "../src/domain/wallet-adapters.js";

test("wallet adapter registry exposes six payout integrations", () => {
  clearWalletAdaptersForTest();

  const adapters = listWalletAdapters();
  assert.equal(adapters.length, 6);

  const providerIds = adapters.map((item) => item.providerId).sort();
  assert.deepEqual(providerIds, ["bkash", "easypaisa", "gcash", "nagad", "ovo", "paymaya"]);
  for (const adapter of adapters) {
    assert.deepEqual(adapter.capabilities, ["quote", "kyc_check", "payout", "webhook_signature_verify"]);
  }
});

test("fallback routing retries next provider when primary is unavailable", () => {
  clearWalletAdaptersForTest();

  const payout = executePayoutWithFallback({
    transferId: "transfer-fallback-1",
    recipientId: "customer-fail-gcash-01",
    sourceCurrency: "USD",
    destinationCurrency: "PHP",
    sourceAmount: 100,
    destinationAmount: 5500,
  });

  assert.equal(payout.ok, true);
  assert.equal(payout.value.providerId, "paymaya");
  assert.equal(payout.value.attempts.length, 2);
  assert.equal(payout.value.attempts[0].providerId, "gcash");
  assert.equal(payout.value.attempts[0].status, "failed");
  assert.equal(payout.value.attempts[1].providerId, "paymaya");
  assert.equal(payout.value.attempts[1].status, "success");
});

test("webhook signature verification enforces provider secret", () => {
  clearWalletAdaptersForTest();
  const payload = { transferId: "transfer-1", status: "completed" };
  const signature = crypto.createHmac("sha256", "gcash-secret").update(JSON.stringify(payload)).digest("hex");

  const accepted = verifyProviderWebhookSignature({
    providerId: "gcash",
    payload,
    signature,
  });
  assert.equal(accepted.ok, true);

  const rejected = verifyProviderWebhookSignature({
    providerId: "gcash",
    payload,
    signature: "not-valid",
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.error.code, "signature_invalid");
});
