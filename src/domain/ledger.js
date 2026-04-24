import crypto from "node:crypto";

/**
 * @typedef {{
 * ledgerEntryId: string,
 * journalId: string,
 * transferId: string,
 * account: string,
 * side: "debit" | "credit",
 * amount: number,
 * currency: string,
 * timestamp: string
 * }} LedgerEntry
 */

/** @type {LedgerEntry[]} */
const entries = [];
/** @type {Map<string, LedgerEntry>} */
const entriesById = new Map();

export function appendLedgerEntry(entry) {
  const next = {
    ledgerEntryId: String(entry.ledgerEntryId ?? crypto.randomUUID()),
    journalId: String(entry.journalId ?? crypto.randomUUID()),
    transferId: String(entry.transferId),
    account: String(entry.account),
    side: entry.side === "credit" ? "credit" : "debit",
    amount: Number(entry.amount),
    currency: String(entry.currency ?? "USD"),
    timestamp: entry.timestamp ? String(entry.timestamp) : new Date().toISOString(),
  };
  if (!Number.isFinite(next.amount) || next.amount <= 0) {
    throw new Error("invalid_ledger_amount");
  }
  entries.push(Object.freeze(next));
  entriesById.set(next.ledgerEntryId, next);
  return next;
}

export function listLedgerEntriesByTransferId(transferId) {
  return entries.filter((entry) => entry.transferId === transferId);
}

export function getLedgerEntryById(ledgerEntryId) {
  return entriesById.get(ledgerEntryId) ?? null;
}

export function appendDoubleEntry(input) {
  const journalId = crypto.randomUUID();
  const amount = Number(input.amount);
  const currency = String(input.currency ?? "USD");
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error("invalid_journal_amount");
  }
  const debit = appendLedgerEntry({
    journalId,
    transferId: input.transferId,
    account: String(input.debitAccount),
    side: "debit",
    amount,
    currency,
  });
  const credit = appendLedgerEntry({
    journalId,
    transferId: input.transferId,
    account: String(input.creditAccount),
    side: "credit",
    amount,
    currency,
  });
  return Object.freeze([debit, credit]);
}

export function reconcileTransferEntries(transferId) {
  const transferEntries = listLedgerEntriesByTransferId(transferId);
  let debitTotal = 0;
  let creditTotal = 0;

  for (const entry of transferEntries) {
    if (entry.side === "debit") {
      debitTotal += entry.amount;
    } else {
      creditTotal += entry.amount;
    }
  }

  return {
    transferId,
    debitTotal: Number(debitTotal.toFixed(2)),
    creditTotal: Number(creditTotal.toFixed(2)),
    balanced: Math.abs(debitTotal - creditTotal) < 0.00001,
    entryCount: transferEntries.length,
  };
}

export function clearLedgerForTest() {
  entries.splice(0, entries.length);
  entriesById.clear();
}
