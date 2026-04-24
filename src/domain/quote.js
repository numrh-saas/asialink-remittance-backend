import crypto from "node:crypto";

const MAX_FEE_BPS = 10_000;
const DEFAULT_TTL_SECONDS = 60;

/** @type {Map<string, {
 * quoteId: string,
 * sourceAmount: number,
 * sourceCurrency: string,
 * destinationCurrency: string,
 * fxRate: number,
 * feeBps: number,
 * feeAmount: number,
 * netAmount: number,
 * destinationAmount: number,
 * createdAt: string,
 * expiresAt: string
 * }>} */
const lockedQuotes = new Map();

export function calculateQuote(input) {
  const amount = Number(input.amount);
  const fxRate = Number(input.fxRate);
  const feeBps = Number(input.feeBps);

  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: "amount_must_be_positive" };
  }
  if (!Number.isFinite(fxRate) || fxRate <= 0) {
    return { ok: false, error: "fx_rate_must_be_positive" };
  }
  if (!Number.isFinite(feeBps) || feeBps < 0 || feeBps > MAX_FEE_BPS) {
    return { ok: false, error: "fee_bps_out_of_range" };
  }

  const feeAmount = Number(((amount * feeBps) / MAX_FEE_BPS).toFixed(2));
  const netAmount = Number((amount - feeAmount).toFixed(2));
  const destinationAmount = Number((netAmount * fxRate).toFixed(2));

  return {
    ok: true,
    value: {
      sourceAmount: amount,
      fxRate,
      feeBps,
      feeAmount,
      netAmount,
      destinationAmount,
    },
  };
}

export function lockQuote(input) {
  const sourceCurrency = String(input.sourceCurrency ?? "").trim().toUpperCase();
  const destinationCurrency = String(input.destinationCurrency ?? "").trim().toUpperCase();
  const ttlSeconds = Number(input.ttlSeconds ?? DEFAULT_TTL_SECONDS);
  const quote = calculateQuote({
    amount: input.sourceAmount,
    fxRate: input.fxRate,
    feeBps: input.feeBps,
  });

  if (!sourceCurrency || !destinationCurrency) {
    return { ok: false, error: "currency_is_required" };
  }
  if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) {
    return { ok: false, error: "ttl_seconds_must_be_positive" };
  }
  if (!quote.ok) {
    return quote;
  }

  const quoteId = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();
  const locked = {
    quoteId,
    sourceCurrency,
    destinationCurrency,
    createdAt,
    expiresAt,
    sourceAmount: quote.value.sourceAmount,
    fxRate: quote.value.fxRate,
    feeBps: quote.value.feeBps,
    feeAmount: quote.value.feeAmount,
    netAmount: quote.value.netAmount,
    destinationAmount: quote.value.destinationAmount,
  };
  lockedQuotes.set(quoteId, Object.freeze(locked));

  return { ok: true, value: locked };
}

export function getLockedQuote(quoteId) {
  return lockedQuotes.get(quoteId) ?? null;
}

export function clearLockedQuotesForTest() {
  lockedQuotes.clear();
}
