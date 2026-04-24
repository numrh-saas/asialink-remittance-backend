function normalizeCorridor(sourceCurrency, destinationCurrency) {
  return `${String(sourceCurrency ?? "").toUpperCase()}->${String(destinationCurrency ?? "").toUpperCase()}`;
}

function freeze(value) {
  return Object.freeze(value);
}

/** @type {Map<string, Array<object>>} */
const outcomesByCorridor = new Map();

function roundPct(numerator, denominator) {
  if (denominator <= 0) {
    return 0;
  }
  return Number(((numerator / denominator) * 100).toFixed(2));
}

export function recordPayoutRoutingOutcome(input) {
  const corridor = input.corridor
    ? String(input.corridor).toUpperCase()
    : normalizeCorridor(input.sourceCurrency, input.destinationCurrency);
  if (!corridor || corridor === "->") {
    return { ok: false, error: "corridor_required" };
  }

  const row = freeze({
    transferId: String(input.transferId ?? ""),
    corridor,
    success: Boolean(input.success),
    attempts: Array.isArray(input.attempts) ? input.attempts.map((attempt) => freeze({ ...attempt })) : [],
    finalProviderId: input.finalProviderId ? String(input.finalProviderId) : null,
    errorCode: input.errorCode ? String(input.errorCode) : null,
    occurredAt: input.occurredAt ? String(input.occurredAt) : new Date().toISOString(),
  });

  const current = outcomesByCorridor.get(corridor) ?? [];
  outcomesByCorridor.set(corridor, [...current, row]);
  return { ok: true, value: row };
}

export function getCorridorPayoutSuccessDashboard() {
  const corridors = [...outcomesByCorridor.keys()].sort();
  const summaries = corridors.map((corridor) => {
    const outcomes = outcomesByCorridor.get(corridor) ?? [];
    const totalPayouts = outcomes.length;
    const successfulPayouts = outcomes.filter((row) => row.success).length;
    const failedPayouts = totalPayouts - successfulPayouts;
    const fallbackUsedCount = outcomes.filter((row) => row.attempts.length > 1).length;
    const lastOccurredAt = outcomes.at(-1)?.occurredAt ?? null;

    return freeze({
      corridor,
      totalPayouts,
      successfulPayouts,
      failedPayouts,
      successRatePct: roundPct(successfulPayouts, totalPayouts),
      fallbackUsedCount,
      fallbackUsedRatePct: roundPct(fallbackUsedCount, totalPayouts),
      lastOccurredAt,
    });
  });

  const totals = summaries.reduce(
    (acc, row) => ({
      totalPayouts: acc.totalPayouts + row.totalPayouts,
      successfulPayouts: acc.successfulPayouts + row.successfulPayouts,
      failedPayouts: acc.failedPayouts + row.failedPayouts,
      fallbackUsedCount: acc.fallbackUsedCount + row.fallbackUsedCount,
    }),
    { totalPayouts: 0, successfulPayouts: 0, failedPayouts: 0, fallbackUsedCount: 0 },
  );

  return freeze({
    seededFrom: "adapter_routing_outcomes",
    generatedAt: new Date().toISOString(),
    totals: freeze({
      ...totals,
      successRatePct: roundPct(totals.successfulPayouts, totals.totalPayouts),
      fallbackUsedRatePct: roundPct(totals.fallbackUsedCount, totals.totalPayouts),
    }),
    corridors: summaries,
  });
}

export function clearPayoutDashboardForTest() {
  outcomesByCorridor.clear();
}
