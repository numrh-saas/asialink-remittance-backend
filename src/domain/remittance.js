import crypto from "node:crypto";
import { appendDoubleEntry, listLedgerEntriesByTransferId, reconcileTransferEntries } from "./ledger.js";
import { appendOutboxEvent, listOutboxEventsByTransferId } from "./outbox.js";
import { getLockedQuote } from "./quote.js";
import { executePayoutWithFallback } from "./wallet-adapters.js";
import { clearPayoutDashboardForTest, recordPayoutRoutingOutcome } from "./payout-dashboard.js";
import {
  clearComplianceForTest,
  createAuditEvidenceBundle,
  escalateCaseToSar,
  evaluateTransferCompliance,
  getComplianceByTransferId,
  getComplianceCaseById,
  listEvidenceByTransferId,
  overrideComplianceDecision,
  validateEvidenceTrail,
} from "./compliance.js";

const TRANSFER_STATUS = Object.freeze({
  INITIATED: "initiated",
  PAYOUT_READY: "payout_ready",
  CANCELLED: "cancelled",
  COMPLIANCE_REVIEW: "compliance_review",
  COMPLIANCE_BLOCKED: "compliance_blocked",
});

/** @type {Map<string, object>} */
const transfers = new Map();
/** @type {Map<string, { transferId: string, requestHash: string }>} */
const transfersByIdempotencyKey = new Map();

function stableHashForRequest(input) {
  const normalized = JSON.stringify({
    transferId: String(input.transferId),
    quoteId: String(input.quoteId),
    senderId: String(input.senderId),
    recipientId: String(input.recipientId),
  });
  return crypto.createHash("sha256").update(normalized).digest("hex");
}

function freezeTransfer(transfer) {
  return Object.freeze({ ...transfer });
}

function createTransferRecord(input, quote) {
  const transfer = {
    transferId: String(input.transferId),
    quoteId: String(input.quoteId),
    senderId: String(input.senderId),
    recipientId: String(input.recipientId),
    sourceAmount: quote.sourceAmount,
    sourceCurrency: quote.sourceCurrency,
    destinationAmount: quote.destinationAmount,
    destinationCurrency: quote.destinationCurrency,
    feeAmount: quote.feeAmount,
    feeBps: quote.feeBps,
    fxRate: quote.fxRate,
    status: TRANSFER_STATUS.INITIATED,
    payoutStatus: "not_started",
    payoutProviderId: null,
    payoutReference: null,
    payoutAttempts: [],
    payoutError: null,
    complianceDecision: "pending",
    complianceCaseId: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ledgerEntryIds: [],
  };
  return freezeTransfer(transfer);
}

function statusForComplianceDecision(decision) {
  if (decision === "approved") {
    return TRANSFER_STATUS.INITIATED;
  }
  if (decision === "blocked") {
    return TRANSFER_STATUS.COMPLIANCE_BLOCKED;
  }
  return TRANSFER_STATUS.COMPLIANCE_REVIEW;
}

export function initiateTransfer(input, idempotencyKey) {
  const transferId = String(input.transferId ?? "").trim();
  const quoteId = String(input.quoteId ?? "").trim();
  const senderId = String(input.senderId ?? "").trim();
  const recipientId = String(input.recipientId ?? "").trim();
  const idemKey = String(idempotencyKey ?? "").trim();
  const quote = getLockedQuote(quoteId);

  if (!idemKey) {
    return { ok: false, error: "idempotency_key_required" };
  }
  if (!transferId || !quoteId || !senderId || !recipientId) {
    return { ok: false, error: "transfer_fields_required" };
  }
  if (!quote) {
    return { ok: false, error: "quote_not_found" };
  }
  if (new Date(quote.expiresAt).getTime() <= Date.now()) {
    return { ok: false, error: "quote_expired" };
  }

  const requestHash = stableHashForRequest({ transferId, quoteId, senderId, recipientId });
  const existingIdem = transfersByIdempotencyKey.get(idemKey);
  if (existingIdem) {
    if (existingIdem.requestHash !== requestHash) {
      return { ok: false, error: "idempotency_key_conflict" };
    }
    const existingTransfer = transfers.get(existingIdem.transferId);
    return { ok: true, created: false, value: existingTransfer };
  }

  const existingTransfer = transfers.get(transferId);
  if (existingTransfer) {
    return { ok: false, error: "transfer_id_exists" };
  }

  const transfer = createTransferRecord({ transferId, quoteId, senderId, recipientId }, quote);
  transfers.set(transferId, transfer);
  transfersByIdempotencyKey.set(idemKey, { transferId, requestHash });

  const compliance = evaluateTransferCompliance(transfer, input.complianceContext ?? {});
  const transferWithCompliance = storeTransfer({
    ...transfer,
    status: statusForComplianceDecision(compliance.decision),
    complianceDecision: compliance.decision,
    complianceCaseId: compliance.caseId,
    updatedAt: new Date().toISOString(),
  });

  appendOutboxEvent({
    transferId,
    type: "transfer.initiated",
    payload: { transferId, quoteId },
  });
  appendOutboxEvent({
    transferId,
    type: "compliance.decision_recorded",
    payload: {
      transferId,
      decision: compliance.decision,
      caseId: compliance.caseId,
      reasonCodes: compliance.reasonCodes,
    },
  });

  return { ok: true, created: true, value: transferWithCompliance };
}

export function getTransferById(transferId) {
  return transfers.get(String(transferId)) ?? null;
}

function storeTransfer(transfer) {
  const frozen = freezeTransfer(transfer);
  transfers.set(frozen.transferId, frozen);
  return frozen;
}

export function cancelTransfer(transferId) {
  const existing = getTransferById(transferId);
  if (!existing) {
    return { ok: false, error: "transfer_not_found" };
  }
  if (existing.status === TRANSFER_STATUS.PAYOUT_READY) {
    return { ok: false, error: "cannot_cancel_payout_ready_transfer" };
  }
  if (existing.status === TRANSFER_STATUS.CANCELLED) {
    return { ok: true, value: existing, idempotent: true };
  }

  const updated = storeTransfer({
    ...existing,
    status: TRANSFER_STATUS.CANCELLED,
    updatedAt: new Date().toISOString(),
  });

  appendOutboxEvent({
    transferId: updated.transferId,
    type: "transfer.cancelled",
    payload: { transferId: updated.transferId },
  });

  return { ok: true, value: updated, idempotent: false };
}

export function markTransferPayoutReady(transferId) {
  const existing = getTransferById(transferId);
  if (!existing) {
    return { ok: false, error: "transfer_not_found" };
  }
  if (existing.status === TRANSFER_STATUS.CANCELLED) {
    return { ok: false, error: "cannot_progress_cancelled_transfer" };
  }
  if (existing.complianceDecision !== "approved") {
    return { ok: false, error: "cannot_progress_unapproved_compliance_decision" };
  }
  if (existing.status === TRANSFER_STATUS.PAYOUT_READY) {
    return { ok: true, value: existing, idempotent: true };
  }

  const payout = executePayoutWithFallback({
    transferId: existing.transferId,
    recipientId: existing.recipientId,
    sourceCurrency: existing.sourceCurrency,
    destinationCurrency: existing.destinationCurrency,
    sourceAmount: existing.sourceAmount,
    destinationAmount: existing.destinationAmount,
  });
  if (!payout.ok) {
    recordPayoutRoutingOutcome({
      transferId: existing.transferId,
      sourceCurrency: existing.sourceCurrency,
      destinationCurrency: existing.destinationCurrency,
      success: false,
      attempts: payout.attempts,
      errorCode: payout.error.code,
    });
    return {
      ok: false,
      error: payout.error.code,
      details: {
        attempts: payout.attempts,
        category: payout.error.category,
        retryable: payout.error.retryable,
      },
    };
  }

  recordPayoutRoutingOutcome({
    transferId: existing.transferId,
    sourceCurrency: existing.sourceCurrency,
    destinationCurrency: existing.destinationCurrency,
    success: true,
    attempts: payout.value.attempts,
    finalProviderId: payout.value.providerId,
  });

  const ledgerEntries = appendDoubleEntry({
    transferId: existing.transferId,
    amount: existing.sourceAmount,
    currency: existing.sourceCurrency,
    debitAccount: "customer_clearing",
    creditAccount: "partner_settlement",
  });

  const updated = storeTransfer({
    ...existing,
    status: TRANSFER_STATUS.PAYOUT_READY,
    payoutStatus: payout.value.status,
    payoutProviderId: payout.value.providerId,
    payoutReference: payout.value.providerPayoutId,
    payoutAttempts: payout.value.attempts,
    payoutError: null,
    ledgerEntryIds: ledgerEntries.map((entry) => entry.ledgerEntryId),
    updatedAt: new Date().toISOString(),
  });

  appendOutboxEvent({
    transferId: updated.transferId,
    type: "transfer.payout_ready",
    payload: {
      transferId: updated.transferId,
      ledgerEntryIds: updated.ledgerEntryIds,
      payoutProviderId: updated.payoutProviderId,
      payoutReference: updated.payoutReference,
      payoutAttempts: updated.payoutAttempts,
      reconciliation: reconcileTransferEntries(updated.transferId),
    },
  });

  return { ok: true, value: updated, idempotent: false };
}

export function getTransferTrace(transferId) {
  const transfer = getTransferById(transferId);
  if (!transfer) {
    return null;
  }
  const compliance = getComplianceByTransferId(transferId);
  const caseRecord = compliance?.caseId ? getComplianceCaseById(compliance.caseId) : null;
  return {
    transfer,
    compliance,
    caseRecord,
    evidenceTrail: listEvidenceByTransferId(transferId),
    evidenceChain: validateEvidenceTrail(transferId),
    outboxEvents: listOutboxEventsByTransferId(transferId),
    reconciliation: reconcileTransferEntries(transferId),
  };
}

export function getTransferCompliance(transferId) {
  const transfer = getTransferById(transferId);
  if (!transfer) {
    return null;
  }
  const compliance = getComplianceByTransferId(transferId);
  const caseRecord = compliance?.caseId ? getComplianceCaseById(compliance.caseId) : null;
  return {
    transferId,
    transferStatus: transfer.status,
    compliance,
    caseRecord,
    evidenceTrail: listEvidenceByTransferId(transferId),
    evidenceChain: validateEvidenceTrail(transferId),
  };
}

export function overrideTransferCompliance(transferId, input) {
  const transfer = getTransferById(transferId);
  if (!transfer) {
    return { ok: false, error: "transfer_not_found" };
  }

  const result = overrideComplianceDecision(transferId, input);
  if (!result.ok) {
    return result;
  }

  const decision = result.value.compliance.decision;
  const updatedTransfer = storeTransfer({
    ...transfer,
    status: statusForComplianceDecision(decision),
    complianceDecision: decision,
    updatedAt: new Date().toISOString(),
  });

  appendOutboxEvent({
    transferId,
    type: "compliance.override_recorded",
    payload: {
      transferId,
      decision,
      caseId: result.value.caseRecord.caseId,
      analystId: input.analystId,
      reason: input.reason,
    },
  });

  return {
    ok: true,
    value: {
      transfer: updatedTransfer,
      compliance: result.value.compliance,
      caseRecord: result.value.caseRecord,
    },
  };
}

export function getComplianceCase(caseId) {
  return getComplianceCaseById(caseId);
}

export function escalateComplianceCase(caseId, input) {
  const result = escalateCaseToSar(caseId, input);
  if (!result.ok) {
    return result;
  }
  if (result.value.hook) {
    appendOutboxEvent({
      transferId: result.value.caseRecord.transferId,
      type: "compliance.sar_escalation_requested",
      payload: result.value.hook,
    });
  }
  return result;
}

export function getTransferEvidenceBundle(transferId) {
  const transfer = getTransferById(transferId);
  if (!transfer) {
    return null;
  }

  return createAuditEvidenceBundle({
    transferId,
    outboxEvents: listOutboxEventsByTransferId(transferId),
    ledgerEntries: listLedgerEntriesByTransferId(transferId),
    reconciliation: reconcileTransferEntries(transferId),
  });
}

export function clearRemittanceForTest() {
  transfers.clear();
  transfersByIdempotencyKey.clear();
  clearComplianceForTest();
  clearPayoutDashboardForTest();
}
