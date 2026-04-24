import crypto from "node:crypto";

/** @type {Map<string, object>} */
const complianceByTransferId = new Map();
/** @type {Map<string, object>} */
const casesById = new Map();
/** @type {Map<string, object[]>} */
const evidenceByTransferId = new Map();
/** @type {Map<string, { records: { timestamp: string, amount: number, destinationCurrency: string }[] }>} */
const senderActivity = new Map();

const DECISIONS = Object.freeze({
  APPROVED: "approved",
  MANUAL_REVIEW: "manual_review",
  BLOCKED: "blocked",
});

function canonicalize(value) {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalize(item));
  }
  if (value && typeof value === "object") {
    return Object.keys(value)
      .sort()
      .reduce((acc, key) => {
        acc[key] = canonicalize(value[key]);
        return acc;
      }, {});
  }
  return value;
}

function hashObject(value) {
  return crypto.createHash("sha256").update(JSON.stringify(canonicalize(value))).digest("hex");
}

function freezeObject(value) {
  return Object.freeze({ ...value });
}

function addEvidence(transferId, input) {
  const existing = evidenceByTransferId.get(transferId) ?? [];
  const previous = existing[existing.length - 1] ?? null;
  const event = {
    evidenceId: crypto.randomUUID(),
    sequence: existing.length + 1,
    transferId,
    category: String(input.category),
    action: String(input.action),
    actorType: String(input.actorType ?? "system"),
    actorId: String(input.actorId ?? "compliance-engine"),
    details: freezeObject(input.details ?? {}),
    timestamp: new Date().toISOString(),
    previousHash: previous ? previous.hash : null,
  };
  const hash = hashObject({
    sequence: event.sequence,
    transferId: event.transferId,
    category: event.category,
    action: event.action,
    actorType: event.actorType,
    actorId: event.actorId,
    details: event.details,
    timestamp: event.timestamp,
    previousHash: event.previousHash,
  });
  const frozen = Object.freeze({ ...event, hash });
  existing.push(frozen);
  evidenceByTransferId.set(transferId, existing);
  return frozen;
}

function evaluateMonitoring(senderId, destinationCurrency, amount) {
  const now = Date.now();
  const twentyFourHoursAgo = now - 24 * 60 * 60 * 1000;
  const oneHourAgo = now - 60 * 60 * 1000;

  const activity = senderActivity.get(senderId) ?? { records: [] };
  const kept = activity.records.filter((record) => new Date(record.timestamp).getTime() >= twentyFourHoursAgo);

  const withinOneHour = kept.filter((record) => new Date(record.timestamp).getTime() >= oneHourAgo);
  const oneHourVolume = withinOneHour.reduce((sum, record) => sum + record.amount, 0);
  const structuringCount = kept.filter((record) => record.amount >= 900 && record.amount < 1000).length;
  const knownCorridors = new Set(kept.map((record) => record.destinationCurrency));

  const flags = [];
  if (withinOneHour.length >= 3 && oneHourVolume + amount > 3000) {
    flags.push({ code: "velocity_spike", severity: "medium" });
  }
  if (amount >= 900 && amount < 1000 && structuringCount >= 2) {
    flags.push({ code: "structuring_indicator", severity: "medium" });
  }
  if (kept.length >= 2 && !knownCorridors.has(destinationCurrency)) {
    flags.push({ code: "unusual_route", severity: "medium" });
  }

  kept.push({ timestamp: new Date().toISOString(), amount, destinationCurrency });
  senderActivity.set(senderId, { records: kept });

  return {
    flags,
    metrics: Object.freeze({
      oneHourTransferCount: withinOneHour.length + 1,
      oneHourVolume: Number((oneHourVolume + amount).toFixed(2)),
      twentyFourHourTransferCount: kept.length,
      knownCorridorCount: knownCorridors.size,
    }),
  };
}

function decide(screeningFlags, monitoringFlags) {
  const hasHardStop = screeningFlags.some((flag) => flag.severity === "critical" || flag.severity === "high");
  if (hasHardStop) {
    return DECISIONS.BLOCKED;
  }
  if (screeningFlags.length > 0 || monitoringFlags.length > 0) {
    return DECISIONS.MANUAL_REVIEW;
  }
  return DECISIONS.APPROVED;
}

export function evaluateTransferCompliance(transfer, context = {}) {
  const screeningFlags = [];

  const senderKycStatus = String(context.senderKycStatus ?? "verified").toLowerCase();
  const senderKybStatus = String(context.senderKybStatus ?? "verified").toLowerCase();
  const sanctionsHits = Array.isArray(context.sanctionsHits) ? context.sanctionsHits.map((value) => String(value)) : [];
  const pepHits = Array.isArray(context.pepHits) ? context.pepHits.map((value) => String(value)) : [];
  const requiresKyb = Boolean(context.requiresKyb);

  if (senderKycStatus !== "verified") {
    screeningFlags.push({ code: "sender_kyc_unverified", severity: "high" });
  }
  if (requiresKyb && senderKybStatus !== "verified") {
    screeningFlags.push({ code: "sender_kyb_unverified", severity: "high" });
  }
  if (sanctionsHits.length > 0) {
    screeningFlags.push({ code: "sanctions_match", severity: "critical", matches: sanctionsHits });
  }
  if (pepHits.length > 0) {
    screeningFlags.push({ code: "pep_match", severity: "medium", matches: pepHits });
  }
  if (context.forceManualReview) {
    screeningFlags.push({ code: "forced_manual_review", severity: "medium" });
  }

  const monitoring = evaluateMonitoring(
    transfer.senderId,
    transfer.destinationCurrency,
    Number(transfer.sourceAmount),
  );

  const decision = decide(screeningFlags, monitoring.flags);
  const caseNeeded = decision !== DECISIONS.APPROVED;
  const caseId = caseNeeded ? crypto.randomUUID() : null;
  const reasonCodes = [...screeningFlags.map((flag) => flag.code), ...monitoring.flags.map((flag) => flag.code)];

  const complianceRecord = freezeObject({
    transferId: transfer.transferId,
    decision,
    caseId,
    reasonCodes: Object.freeze(reasonCodes),
    evaluatedAt: new Date().toISOString(),
    screening: freezeObject({
      senderKycStatus,
      senderKybStatus,
      sanctionsHits: Object.freeze(sanctionsHits),
      pepHits: Object.freeze(pepHits),
      flags: Object.freeze(screeningFlags.map((flag) => freezeObject(flag))),
    }),
    monitoring: freezeObject({
      flags: Object.freeze(monitoring.flags.map((flag) => freezeObject(flag))),
      metrics: monitoring.metrics,
    }),
  });
  complianceByTransferId.set(transfer.transferId, complianceRecord);

  if (caseNeeded) {
    const caseRecord = freezeObject({
      caseId,
      transferId: transfer.transferId,
      status: "open",
      disposition: "pending_review",
      sarStatus: "not_escalated",
      reasonCodes: Object.freeze(reasonCodes),
      openedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    casesById.set(caseId, caseRecord);
  }

  addEvidence(transfer.transferId, {
    category: "screening",
    action: "screening_completed",
    details: {
      senderKycStatus,
      senderKybStatus,
      sanctionsHitCount: sanctionsHits.length,
      pepHitCount: pepHits.length,
      flagCount: screeningFlags.length,
    },
  });
  addEvidence(transfer.transferId, {
    category: "monitoring",
    action: "rules_evaluated",
    details: {
      flagCodes: monitoring.flags.map((flag) => flag.code),
      metrics: monitoring.metrics,
    },
  });
  addEvidence(transfer.transferId, {
    category: "decision",
    action: "decision_recorded",
    details: {
      decision,
      caseId,
      reasonCodes,
    },
  });
  if (caseNeeded) {
    addEvidence(transfer.transferId, {
      category: "case_management",
      action: "case_opened",
      details: { caseId, reasonCodes },
    });
  }

  return complianceRecord;
}

export function getComplianceByTransferId(transferId) {
  return complianceByTransferId.get(String(transferId)) ?? null;
}

export function getComplianceCaseById(caseId) {
  return casesById.get(String(caseId)) ?? null;
}

function updateCase(caseRecord) {
  const frozen = freezeObject(caseRecord);
  casesById.set(frozen.caseId, frozen);
  return frozen;
}

function updateCompliance(record) {
  const frozen = freezeObject(record);
  complianceByTransferId.set(frozen.transferId, frozen);
  return frozen;
}

export function overrideComplianceDecision(transferId, input) {
  const existing = getComplianceByTransferId(transferId);
  if (!existing) {
    return { ok: false, error: "compliance_not_found" };
  }
  if (!existing.caseId) {
    return { ok: false, error: "override_not_applicable" };
  }

  const analystId = String(input.analystId ?? "").trim();
  const reason = String(input.reason ?? "").trim();
  const requestedDecision = String(input.decision ?? "").trim();

  if (!analystId) {
    return { ok: false, error: "analyst_id_required" };
  }
  if (!reason) {
    return { ok: false, error: "override_reason_required" };
  }
  if (![DECISIONS.APPROVED, DECISIONS.MANUAL_REVIEW, DECISIONS.BLOCKED].includes(requestedDecision)) {
    return { ok: false, error: "invalid_override_decision" };
  }

  const caseRecord = getComplianceCaseById(existing.caseId);
  if (!caseRecord) {
    return { ok: false, error: "compliance_case_not_found" };
  }
  if (caseRecord.status !== "open") {
    return { ok: false, error: "compliance_case_closed" };
  }

  const updatedCompliance = updateCompliance({
    ...existing,
    decision: requestedDecision,
    updatedAt: new Date().toISOString(),
    override: freezeObject({
      analystId,
      reason,
      timestamp: new Date().toISOString(),
    }),
  });

  let updatedCase = caseRecord;
  if (requestedDecision === DECISIONS.APPROVED || requestedDecision === DECISIONS.BLOCKED) {
    updatedCase = updateCase({
      ...caseRecord,
      status: "closed",
      disposition: requestedDecision === DECISIONS.APPROVED ? "cleared_by_override" : "rejected_by_override",
      updatedAt: new Date().toISOString(),
    });
  }

  addEvidence(transferId, {
    category: "case_management",
    action: "analyst_override",
    actorType: "analyst",
    actorId: analystId,
    details: {
      previousDecision: existing.decision,
      nextDecision: requestedDecision,
      reason,
      caseId: existing.caseId,
    },
  });

  return { ok: true, value: { compliance: updatedCompliance, caseRecord: updatedCase } };
}

export function escalateCaseToSar(caseId, input) {
  const existing = getComplianceCaseById(caseId);
  if (!existing) {
    return { ok: false, error: "compliance_case_not_found" };
  }
  const analystId = String(input.analystId ?? "").trim();
  const narrative = String(input.narrative ?? "").trim();
  if (!analystId) {
    return { ok: false, error: "analyst_id_required" };
  }
  if (!narrative) {
    return { ok: false, error: "sar_narrative_required" };
  }
  if (existing.sarStatus === "escalated") {
    return { ok: true, idempotent: true, value: { caseRecord: existing, hook: null } };
  }

  const updated = updateCase({
    ...existing,
    sarStatus: "escalated",
    disposition: "sar_escalated",
    updatedAt: new Date().toISOString(),
  });

  addEvidence(updated.transferId, {
    category: "case_management",
    action: "sar_escalated",
    actorType: "analyst",
    actorId: analystId,
    details: {
      caseId: updated.caseId,
      narrative,
    },
  });

  return {
    ok: true,
    idempotent: false,
    value: {
      caseRecord: updated,
      hook: Object.freeze({
        type: "sar.escalation.requested",
        caseId: updated.caseId,
        transferId: updated.transferId,
        analystId,
        narrative,
        requestedAt: new Date().toISOString(),
      }),
    },
  };
}

export function listEvidenceByTransferId(transferId) {
  return evidenceByTransferId.get(String(transferId)) ?? [];
}

export function validateEvidenceTrail(transferId) {
  const events = listEvidenceByTransferId(transferId);
  let previousHash = null;
  for (const event of events) {
    const recomputed = hashObject({
      sequence: event.sequence,
      transferId: event.transferId,
      category: event.category,
      action: event.action,
      actorType: event.actorType,
      actorId: event.actorId,
      details: event.details,
      timestamp: event.timestamp,
      previousHash: event.previousHash,
    });
    if (event.previousHash !== previousHash || event.hash !== recomputed) {
      return { valid: false, rootHash: null, eventCount: events.length };
    }
    previousHash = event.hash;
  }
  return { valid: true, rootHash: previousHash, eventCount: events.length };
}

export function createAuditEvidenceBundle(input) {
  const transferId = String(input.transferId);
  const compliance = getComplianceByTransferId(transferId);
  const caseRecord = compliance?.caseId ? getComplianceCaseById(compliance.caseId) : null;
  const evidenceTrail = listEvidenceByTransferId(transferId);
  const chain = validateEvidenceTrail(transferId);
  const bundle = {
    transferId,
    generatedAt: new Date().toISOString(),
    compliance,
    caseRecord,
    evidenceTrail,
    evidenceChain: chain,
    outboxEvents: input.outboxEvents ?? [],
    ledgerEntries: input.ledgerEntries ?? [],
    reconciliation: input.reconciliation ?? null,
  };
  return Object.freeze({
    ...bundle,
    packageHash: hashObject(bundle),
  });
}

export function clearComplianceForTest() {
  complianceByTransferId.clear();
  casesById.clear();
  evidenceByTransferId.clear();
  senderActivity.clear();
}
