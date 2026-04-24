import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { routeRequest } from "../src/routes/index.js";
import { clearLedgerForTest } from "../src/domain/ledger.js";
import { clearOutboxForTest } from "../src/domain/outbox.js";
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
  return { server, baseUrl: `http://127.0.0.1:${address.port}` };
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

test("corridor payout success dashboard is seeded from routing outcomes", async () => {
  clearRemittanceForTest();
  clearLedgerForTest();
  clearOutboxForTest();
  clearLockedQuotesForTest();

  const { server, baseUrl } = await startServer();
  try {
    const successQuote = await lockQuote(baseUrl);
    const successCreate = await fetch(`${baseUrl}/transfers`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "idempotency-key": "idem-dashboard-success",
      },
      body: JSON.stringify({
        transferId: "t-dashboard-success",
        quoteId: successQuote.quoteId,
        senderId: "sender-dashboard-1",
        recipientId: "recipient-fail-gcash-dashboard",
      }),
    });
    assert.equal(successCreate.status, 201);

    const successPayout = await fetch(`${baseUrl}/transfers/t-dashboard-success/payout-ready`, { method: "POST" });
    assert.equal(successPayout.status, 200);

    const failedQuote = await lockQuote(baseUrl);
    const failedCreate = await fetch(`${baseUrl}/transfers`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "idempotency-key": "idem-dashboard-failed",
      },
      body: JSON.stringify({
        transferId: "t-dashboard-failed",
        quoteId: failedQuote.quoteId,
        senderId: "sender-dashboard-2",
        recipientId: "recipient-reject-gcash-dashboard",
      }),
    });
    assert.equal(failedCreate.status, 201);

    const failedPayout = await fetch(`${baseUrl}/transfers/t-dashboard-failed/payout-ready`, { method: "POST" });
    assert.equal(failedPayout.status, 409);

    const dashboardResponse = await fetch(`${baseUrl}/dashboard/payout-success/corridors`);
    assert.equal(dashboardResponse.status, 200);
    const dashboard = await dashboardResponse.json();
    assert.equal(dashboard.seededFrom, "adapter_routing_outcomes");
    assert.equal(dashboard.totals.totalPayouts, 2);
    assert.equal(dashboard.totals.successfulPayouts, 1);
    assert.equal(dashboard.totals.failedPayouts, 1);
    assert.equal(dashboard.totals.successRatePct, 50);
    assert.equal(dashboard.totals.fallbackUsedCount, 1);
    assert.equal(dashboard.totals.fallbackUsedRatePct, 50);

    assert.equal(dashboard.corridors.length, 1);
    assert.equal(dashboard.corridors[0].corridor, "USD->PHP");
    assert.equal(dashboard.corridors[0].totalPayouts, 2);
    assert.equal(dashboard.corridors[0].successfulPayouts, 1);
    assert.equal(dashboard.corridors[0].failedPayouts, 1);
    assert.equal(dashboard.corridors[0].successRatePct, 50);
    assert.equal(dashboard.corridors[0].fallbackUsedCount, 1);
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
