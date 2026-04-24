import test from "node:test";
import assert from "node:assert/strict";
import { calculateQuote, clearLockedQuotesForTest, getLockedQuote, lockQuote } from "../src/domain/quote.js";

test("calculateQuote returns fee/net/destination for valid inputs", () => {
  const result = calculateQuote({ amount: 100, fxRate: 2.5, feeBps: 150 });
  assert.equal(result.ok, true);
  assert.deepEqual(result.value, {
    sourceAmount: 100,
    fxRate: 2.5,
    feeBps: 150,
    feeAmount: 1.5,
    netAmount: 98.5,
    destinationAmount: 246.25,
  });
});

test("lockQuote stores retrievable quote lock with expiry", () => {
  clearLockedQuotesForTest();
  const result = lockQuote({
    sourceAmount: 100,
    sourceCurrency: "USD",
    destinationCurrency: "PHP",
    fxRate: 55,
    feeBps: 100,
    ttlSeconds: 30,
  });

  assert.equal(result.ok, true);
  const lock = getLockedQuote(result.value.quoteId);
  assert.equal(lock?.sourceCurrency, "USD");
  assert.equal(lock?.destinationCurrency, "PHP");
  assert.equal(lock?.destinationAmount, 5445);
});

test("lockQuote rejects invalid currency inputs", () => {
  const result = lockQuote({ sourceAmount: 10, fxRate: 2, feeBps: 10 });
  assert.equal(result.ok, false);
  assert.equal(result.error, "currency_is_required");
});
