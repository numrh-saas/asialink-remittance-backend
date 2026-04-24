import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { routeRequest } from "../src/routes/index.js";
import { clearLedgerForTest, listLedgerEntriesByTransferId } from "../src/domain/ledger.js";
import { clearOutboxForTest, listOutboxEventsByTransferId } from "../src/domain/outbox.js";
import { clearLockedQuotesForTest } from "../src/domain/quote.js";
import { clearRemittanceForTest } from "../src/domain/remittance.js";

function createTestServer() {
  return http.createServer((req, res) => {
    Promise.resolve(routeRequest(req, res)).catch(() => {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "internal_server_error" }));
    });
  });
}

async function startServer() {
  const server = createTestServer();
  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("unexpected_server_address");
  }
  return {
    server,
    baseUrl: `http://127.0.0.1:${address.port}`,
  };
}

async function lockQuote(baseUrl) {
  const response = await fetch(`${baseUrl}/quotes/lock`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      sourceAmount: 100,
      sourceCurrency: "USD",
      destinationCurrency: "PHP",
      fxRate: 55,
      feeBps: 100,
      ttlSeconds: 60,
    }),
  });

  assert.equal(response.status, 201);
  return response.json();
}

test("happy path reaches payout-ready with traceability by transferId and ledgerEntryId", async () => {
  clearRemittanceForTest();
  clearLedgerForTest();
  clearOutboxForTest();
  clearLockedQuotesForTest();

  const { server, baseUrl } = await startServer();
  try {
    const quote = await lockQuote(baseUrl);

    const createResponse = await fetch(`${baseUrl}/transfers`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "idempotency-key": "idem-happy-path",
      },
      body: JSON.stringify({
        transferId: "t-happy-1",
        quoteId: quote.quoteId,
        senderId: "sender-1",
        recipientId: "recipient-1",
      }),
    });

    assert.equal(createResponse.status, 201);
    const created = await createResponse.json();
    assert.equal(created.status, "initiated");

    const payoutResponse = await fetch(`${baseUrl}/transfers/t-happy-1/payout-ready`, {
      method: "POST",
    });
    assert.equal(payoutResponse.status, 200);
    const payoutReady = await payoutResponse.json();
    assert.equal(payoutReady.status, "payout_ready");
    assert.equal(payoutReady.ledgerEntryIds.length, 2);
    assert.equal(payoutReady.payoutProviderId, "gcash");
    assert.equal(payoutReady.payoutAttempts.length, 1);

    const traceResponse = await fetch(`${baseUrl}/transfers/t-happy-1/trace`);
    assert.equal(traceResponse.status, 200);
    const trace = await traceResponse.json();
    assert.equal(trace.transfer.transferId, "t-happy-1");
    assert.equal(trace.outboxEvents.length, 3);
    assert.equal(trace.outboxEvents[0].type, "transfer.initiated");
    assert.equal(trace.outboxEvents[1].type, "compliance.decision_recorded");
    assert.equal(trace.outboxEvents[2].type, "transfer.payout_ready");
    assert.equal(trace.compliance.decision, "approved");
    assert.equal(trace.evidenceChain.valid, true);
    assert.equal(trace.reconciliation.balanced, true);

    const ledgerByIdResponse = await fetch(`${baseUrl}/ledger/entry/${payoutReady.ledgerEntryIds[0]}`);
    assert.equal(ledgerByIdResponse.status, 200);
    const ledgerRow = await ledgerByIdResponse.json();
    assert.equal(ledgerRow.transferId, "t-happy-1");
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }
});

test("payout-ready uses corridor fallback when the primary wallet provider fails", async () => {
  clearRemittanceForTest();
  clearLedgerForTest();
  clearOutboxForTest();
  clearLockedQuotesForTest();

  const { server, baseUrl } = await startServer();
  try {
    const quote = await lockQuote(baseUrl);

    const createResponse = await fetch(`${baseUrl}/transfers`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "idempotency-key": "idem-fallback-1",
      },
      body: JSON.stringify({
        transferId: "t-fallback-1",
        quoteId: quote.quoteId,
        senderId: "sender-fallback",
        recipientId: "recipient-fail-gcash-1",
      }),
    });

    assert.equal(createResponse.status, 201);

    const payoutResponse = await fetch(`${baseUrl}/transfers/t-fallback-1/payout-ready`, { method: "POST" });
    assert.equal(payoutResponse.status, 200);
    const payout = await payoutResponse.json();
    assert.equal(payout.status, "payout_ready");
    assert.equal(payout.payoutProviderId, "paymaya");
    assert.equal(payout.payoutAttempts.length, 2);
    assert.equal(payout.payoutAttempts[0].providerId, "gcash");
    assert.equal(payout.payoutAttempts[0].status, "failed");
    assert.equal(payout.payoutAttempts[1].providerId, "paymaya");
    assert.equal(payout.payoutAttempts[1].status, "success");
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }
});

test("idempotent retries and duplicate requests are handled", async () => {
  clearRemittanceForTest();
  clearLedgerForTest();
  clearOutboxForTest();
  clearLockedQuotesForTest();

  const { server, baseUrl } = await startServer();
  try {
    const quote = await lockQuote(baseUrl);
    const payload = {
      transferId: "t-idem-1",
      quoteId: quote.quoteId,
      senderId: "sender-2",
      recipientId: "recipient-2",
    };

    const first = await fetch(`${baseUrl}/transfers`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": "idem-key-1" },
      body: JSON.stringify(payload),
    });
    assert.equal(first.status, 201);

    const retry = await fetch(`${baseUrl}/transfers`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": "idem-key-1" },
      body: JSON.stringify(payload),
    });
    assert.equal(retry.status, 200);

    const conflict = await fetch(`${baseUrl}/transfers`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": "idem-key-1" },
      body: JSON.stringify({ ...payload, transferId: "t-idem-2" }),
    });
    assert.equal(conflict.status, 400);
    assert.deepEqual(await conflict.json(), { error: "idempotency_key_conflict" });

    const events = listOutboxEventsByTransferId("t-idem-1");
    assert.equal(events.length, 2);
    assert.equal(events[0].type, "transfer.initiated");
    assert.equal(events[1].type, "compliance.decision_recorded");
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }
});

test("concurrent duplicate create requests produce one transfer journal", async () => {
  clearRemittanceForTest();
  clearLedgerForTest();
  clearOutboxForTest();
  clearLockedQuotesForTest();

  const { server, baseUrl } = await startServer();
  try {
    const quote = await lockQuote(baseUrl);
    const payload = {
      transferId: "t-race-1",
      quoteId: quote.quoteId,
      senderId: "sender-race",
      recipientId: "recipient-race",
    };

    const responses = await Promise.all(
      Array.from({ length: 8 }, () =>
        fetch(`${baseUrl}/transfers`, {
          method: "POST",
          headers: { "content-type": "application/json", "idempotency-key": "idem-race-1" },
          body: JSON.stringify(payload),
        }),
      ),
    );

    const statuses = responses.map((response) => response.status).sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 200, 200, 200, 200, 200, 200, 201]);

    const payoutResponse = await fetch(`${baseUrl}/transfers/t-race-1/payout-ready`, { method: "POST" });
    assert.equal(payoutResponse.status, 200);

    const payoutRetry = await fetch(`${baseUrl}/transfers/t-race-1/payout-ready`, { method: "POST" });
    assert.equal(payoutRetry.status, 200);

    const ledgerRows = listLedgerEntriesByTransferId("t-race-1");
    assert.equal(ledgerRows.length, 2);

    const events = listOutboxEventsByTransferId("t-race-1");
    assert.equal(events.length, 3);
    assert.equal(events[0].type, "transfer.initiated");
    assert.equal(events[1].type, "compliance.decision_recorded");
    assert.equal(events[2].type, "transfer.payout_ready");
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }
});

test("cancel is idempotent and blocks payout-ready transition", async () => {
  clearRemittanceForTest();
  clearLedgerForTest();
  clearOutboxForTest();
  clearLockedQuotesForTest();

  const { server, baseUrl } = await startServer();
  try {
    const quote = await lockQuote(baseUrl);

    await fetch(`${baseUrl}/transfers`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "idempotency-key": "idem-cancel-1",
      },
      body: JSON.stringify({
        transferId: "t-cancel-1",
        quoteId: quote.quoteId,
        senderId: "sender-c",
        recipientId: "recipient-c",
      }),
    });

    const firstCancel = await fetch(`${baseUrl}/transfers/t-cancel-1/cancel`, { method: "POST" });
    assert.equal(firstCancel.status, 200);

    const secondCancel = await fetch(`${baseUrl}/transfers/t-cancel-1/cancel`, { method: "POST" });
    assert.equal(secondCancel.status, 200);

    const payoutAfterCancel = await fetch(`${baseUrl}/transfers/t-cancel-1/payout-ready`, {
      method: "POST",
    });
    assert.equal(payoutAfterCancel.status, 409);
    assert.deepEqual(await payoutAfterCancel.json(), { error: "cannot_progress_cancelled_transfer" });

    const events = listOutboxEventsByTransferId("t-cancel-1");
    assert.equal(events.length, 3);
    assert.equal(events[0].type, "transfer.initiated");
    assert.equal(events[1].type, "compliance.decision_recorded");
    assert.equal(events[2].type, "transfer.cancelled");
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }
});

test("blocked compliance decision opens case and prevents payout progression", async () => {
  clearRemittanceForTest();
  clearLedgerForTest();
  clearOutboxForTest();
  clearLockedQuotesForTest();

  const { server, baseUrl } = await startServer();
  try {
    const quote = await lockQuote(baseUrl);
    const createResponse = await fetch(`${baseUrl}/transfers`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "idempotency-key": "idem-compliance-block-1",
      },
      body: JSON.stringify({
        transferId: "t-compliance-block-1",
        quoteId: quote.quoteId,
        senderId: "sender-cb",
        recipientId: "recipient-cb",
        complianceContext: {
          sanctionsHits: ["OFAC:Person-1"],
        },
      }),
    });
    assert.equal(createResponse.status, 201);
    const created = await createResponse.json();
    assert.equal(created.status, "compliance_blocked");
    assert.equal(created.complianceDecision, "blocked");
    assert.ok(created.complianceCaseId);

    const payoutResponse = await fetch(`${baseUrl}/transfers/t-compliance-block-1/payout-ready`, { method: "POST" });
    assert.equal(payoutResponse.status, 409);
    assert.deepEqual(await payoutResponse.json(), { error: "cannot_progress_unapproved_compliance_decision" });

    const complianceResponse = await fetch(`${baseUrl}/transfers/t-compliance-block-1/compliance`);
    assert.equal(complianceResponse.status, 200);
    const compliance = await complianceResponse.json();
    assert.equal(compliance.compliance.caseId, created.complianceCaseId);
    assert.equal(compliance.evidenceChain.valid, true);

    const bundleResponse = await fetch(`${baseUrl}/transfers/t-compliance-block-1/evidence-bundle`);
    assert.equal(bundleResponse.status, 200);
    const bundle = await bundleResponse.json();
    assert.equal(bundle.evidenceChain.valid, true);
    assert.ok(bundle.packageHash);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }
});

test("analyst override and SAR escalation are attributable in audit chain", async () => {
  clearRemittanceForTest();
  clearLedgerForTest();
  clearOutboxForTest();
  clearLockedQuotesForTest();

  const { server, baseUrl } = await startServer();
  try {
    const quote = await lockQuote(baseUrl);
    const createResponse = await fetch(`${baseUrl}/transfers`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "idempotency-key": "idem-compliance-override-1",
      },
      body: JSON.stringify({
        transferId: "t-compliance-override-1",
        quoteId: quote.quoteId,
        senderId: "sender-co",
        recipientId: "recipient-co",
        complianceContext: {
          pepHits: ["PEP:Subject-1"],
        },
      }),
    });
    assert.equal(createResponse.status, 201);
    const created = await createResponse.json();
    assert.equal(created.status, "compliance_review");
    assert.ok(created.complianceCaseId);

    const sarResponse = await fetch(`${baseUrl}/compliance/cases/${created.complianceCaseId}/escalate-sar`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        analystId: "analyst-1",
        narrative: "Pattern indicates possible layering through exposed person",
      }),
    });
    assert.equal(sarResponse.status, 200);
    const sarResult = await sarResponse.json();
    assert.equal(sarResult.caseRecord.sarStatus, "escalated");
    assert.equal(sarResult.hook.type, "sar.escalation.requested");

    const overrideResponse = await fetch(`${baseUrl}/transfers/t-compliance-override-1/compliance/override`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        analystId: "analyst-1",
        decision: "approved",
        reason: "Reviewed source of funds and destination risk, risk accepted",
      }),
    });
    assert.equal(overrideResponse.status, 200);
    const overrideResult = await overrideResponse.json();
    assert.equal(overrideResult.transfer.complianceDecision, "approved");
    assert.equal(overrideResult.transfer.status, "initiated");

    const complianceResponse = await fetch(`${baseUrl}/transfers/t-compliance-override-1/compliance`);
    assert.equal(complianceResponse.status, 200);
    const compliance = await complianceResponse.json();
    assert.equal(compliance.caseRecord.status, "closed");
    assert.equal(compliance.caseRecord.disposition, "cleared_by_override");
    assert.equal(compliance.evidenceChain.valid, true);

    const overrideEvent = compliance.evidenceTrail.find((event) => event.action === "analyst_override");
    assert.ok(overrideEvent);
    assert.equal(overrideEvent.actorType, "analyst");
    assert.equal(overrideEvent.actorId, "analyst-1");
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }
});
