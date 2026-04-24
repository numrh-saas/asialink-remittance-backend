import test from "node:test";
import assert from "node:assert/strict";
import {
  appendDoubleEntry,
  clearLedgerForTest,
  getLedgerEntryById,
  listLedgerEntriesByTransferId,
  reconcileTransferEntries,
} from "../src/domain/ledger.js";

test("appendDoubleEntry persists immutable balanced entries", () => {
  clearLedgerForTest();

  const rows = appendDoubleEntry({
    transferId: "t-1",
    debitAccount: "customer_clearing",
    creditAccount: "partner_settlement",
    amount: 100,
    currency: "USD",
  });

  assert.equal(rows.length, 2);
  assert.equal(rows[0].journalId, rows[1].journalId);
  assert.equal(rows[0].side, "debit");
  assert.equal(rows[1].side, "credit");

  const stored = listLedgerEntriesByTransferId("t-1");
  assert.equal(stored.length, 2);
  assert.throws(() => {
    stored[0].amount = 10;
  });

  const byId = getLedgerEntryById(rows[0].ledgerEntryId);
  assert.equal(byId?.transferId, "t-1");
});

test("reconcileTransferEntries reports balanced journals", () => {
  clearLedgerForTest();

  appendDoubleEntry({
    transferId: "t-2",
    debitAccount: "a",
    creditAccount: "b",
    amount: 75.5,
    currency: "USD",
  });

  const result = reconcileTransferEntries("t-2");
  assert.equal(result.entryCount, 2);
  assert.equal(result.debitTotal, 75.5);
  assert.equal(result.creditTotal, 75.5);
  assert.equal(result.balanced, true);
});
