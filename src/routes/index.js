import {
  cancelTransfer,
  escalateComplianceCase,
  getComplianceCase,
  getTransferById,
  getTransferCompliance,
  getTransferEvidenceBundle,
  getTransferTrace,
  initiateTransfer,
  markTransferPayoutReady,
  overrideTransferCompliance,
} from "../domain/remittance.js";
import { getLedgerEntryById, listLedgerEntriesByTransferId, reconcileTransferEntries } from "../domain/ledger.js";
import { getCorridorPayoutSuccessDashboard } from "../domain/payout-dashboard.js";
import {
  listWalletAdapters,
  requestKycCheck,
  requestWalletQuote,
  verifyProviderWebhookSignature,
} from "../domain/wallet-adapters.js";
import { listProviderCredentialMetadata, upsertProviderCredentials } from "../domain/provider-vault.js";
import { lockQuote } from "../domain/quote.js";

async function parseJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) {
    return {};
  }
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function sendJson(res, statusCode, body) {
  res.writeHead(statusCode, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

export async function routeRequest(req, res) {
  if (!req.url) {
    sendJson(res, 400, { error: "missing_url" });
    return;
  }

  const url = new URL(req.url, "http://localhost");
  const transferComplianceMatch = url.pathname.match(/^\/transfers\/([^/]+)\/compliance$/);
  const transferEvidenceMatch = url.pathname.match(/^\/transfers\/([^/]+)\/evidence-bundle$/);
  const transferTraceMatch = url.pathname.match(/^\/transfers\/([^/]+)\/trace$/);
  const transferCancelMatch = url.pathname.match(/^\/transfers\/([^/]+)\/cancel$/);
  const transferPayoutMatch = url.pathname.match(/^\/transfers\/([^/]+)\/payout-ready$/);
  const transferOverrideMatch = url.pathname.match(/^\/transfers\/([^/]+)\/compliance\/override$/);
  const transferGetMatch = url.pathname.match(/^\/transfers\/([^/]+)$/);
  const caseGetMatch = url.pathname.match(/^\/compliance\/cases\/([^/]+)$/);
  const caseSarMatch = url.pathname.match(/^\/compliance\/cases\/([^/]+)\/escalate-sar$/);

  if (req.method === "GET" && url.pathname === "/health") {
    sendJson(res, 200, { ok: true, service: "remittance-backend" });
    return;
  }

  if (req.method === "POST" && url.pathname === "/quotes/lock") {
    const body = await parseJsonBody(req);
    if (body === null) {
      sendJson(res, 400, { error: "invalid_json_body" });
      return;
    }

    const result = lockQuote(body);
    if (!result.ok) {
      sendJson(res, 400, { error: result.error });
      return;
    }

    sendJson(res, 201, result.value);
    return;
  }

  if (req.method === "GET" && url.pathname === "/wallet-adapters") {
    sendJson(res, 200, {
      adapters: listWalletAdapters(),
      configuredCredentials: listProviderCredentialMetadata(),
    });
    return;
  }

  if (req.method === "GET" && url.pathname === "/dashboard/payout-success/corridors") {
    sendJson(res, 200, getCorridorPayoutSuccessDashboard());
    return;
  }

  if (req.method === "POST" && url.pathname === "/wallet-adapters/credentials") {
    const body = await parseJsonBody(req);
    if (body === null) {
      sendJson(res, 400, { error: "invalid_json_body" });
      return;
    }
    const result = upsertProviderCredentials(body.providerId, body);
    if (!result.ok) {
      sendJson(res, 400, { error: result.error });
      return;
    }
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.method === "POST" && url.pathname === "/wallet-adapters/quote") {
    const body = await parseJsonBody(req);
    if (body === null) {
      sendJson(res, 400, { error: "invalid_json_body" });
      return;
    }
    const result = requestWalletQuote(body);
    if (!result.ok) {
      sendJson(res, 400, { error: result.error.code });
      return;
    }
    sendJson(res, 200, result.value);
    return;
  }

  if (req.method === "POST" && url.pathname === "/wallet-adapters/kyc-check") {
    const body = await parseJsonBody(req);
    if (body === null) {
      sendJson(res, 400, { error: "invalid_json_body" });
      return;
    }
    const result = requestKycCheck(body);
    if (!result.ok) {
      sendJson(res, 400, { error: result.error.code });
      return;
    }
    sendJson(res, 200, result.value);
    return;
  }

  if (req.method === "POST" && url.pathname === "/wallet-adapters/webhook/verify") {
    const body = await parseJsonBody(req);
    if (body === null) {
      sendJson(res, 400, { error: "invalid_json_body" });
      return;
    }
    const result = verifyProviderWebhookSignature(body);
    if (!result.ok) {
      sendJson(res, 401, { error: result.error.code });
      return;
    }
    sendJson(res, 200, result.value);
    return;
  }

  if (req.method === "POST" && url.pathname === "/transfers") {
    const body = await parseJsonBody(req);
    if (body === null) {
      sendJson(res, 400, { error: "invalid_json_body" });
      return;
    }

    const result = initiateTransfer(body, req.headers["idempotency-key"]);
    if (!result.ok) {
      sendJson(res, 400, { error: result.error });
      return;
    }

    sendJson(res, result.created ? 201 : 200, result.value);
    return;
  }

  if (req.method === "POST" && transferCancelMatch) {
    const result = cancelTransfer(transferCancelMatch[1]);
    if (!result.ok) {
      sendJson(res, result.error === "transfer_not_found" ? 404 : 409, { error: result.error });
      return;
    }

    sendJson(res, 200, result.value);
    return;
  }

  if (req.method === "POST" && transferPayoutMatch) {
    const result = markTransferPayoutReady(transferPayoutMatch[1]);
    if (!result.ok) {
      const errorBody = { error: result.error };
      if (result.details) {
        errorBody.details = result.details;
      }
      sendJson(res, result.error === "transfer_not_found" ? 404 : 409, errorBody);
      return;
    }

    sendJson(res, 200, result.value);
    return;
  }

  if (req.method === "POST" && transferOverrideMatch) {
    const body = await parseJsonBody(req);
    if (body === null) {
      sendJson(res, 400, { error: "invalid_json_body" });
      return;
    }
    const result = overrideTransferCompliance(transferOverrideMatch[1], body);
    if (!result.ok) {
      sendJson(res, result.error === "transfer_not_found" ? 404 : 409, { error: result.error });
      return;
    }
    sendJson(res, 200, result.value);
    return;
  }

  if (req.method === "POST" && caseSarMatch) {
    const body = await parseJsonBody(req);
    if (body === null) {
      sendJson(res, 400, { error: "invalid_json_body" });
      return;
    }
    const result = escalateComplianceCase(caseSarMatch[1], body);
    if (!result.ok) {
      sendJson(res, result.error === "compliance_case_not_found" ? 404 : 400, { error: result.error });
      return;
    }
    sendJson(res, 200, result.value);
    return;
  }

  if (req.method === "GET" && transferTraceMatch) {
    const trace = getTransferTrace(transferTraceMatch[1]);
    if (!trace) {
      sendJson(res, 404, { error: "transfer_not_found" });
      return;
    }

    sendJson(res, 200, trace);
    return;
  }

  if (req.method === "GET" && transferComplianceMatch) {
    const transferCompliance = getTransferCompliance(transferComplianceMatch[1]);
    if (!transferCompliance) {
      sendJson(res, 404, { error: "transfer_not_found" });
      return;
    }

    sendJson(res, 200, transferCompliance);
    return;
  }

  if (req.method === "GET" && transferEvidenceMatch) {
    const bundle = getTransferEvidenceBundle(transferEvidenceMatch[1]);
    if (!bundle) {
      sendJson(res, 404, { error: "transfer_not_found" });
      return;
    }

    sendJson(res, 200, bundle);
    return;
  }

  if (req.method === "GET" && transferGetMatch) {
    const transfer = getTransferById(transferGetMatch[1]);
    if (!transfer) {
      sendJson(res, 404, { error: "transfer_not_found" });
      return;
    }

    sendJson(res, 200, transfer);
    return;
  }

  if (req.method === "GET" && caseGetMatch) {
    const caseRecord = getComplianceCase(caseGetMatch[1]);
    if (!caseRecord) {
      sendJson(res, 404, { error: "compliance_case_not_found" });
      return;
    }
    sendJson(res, 200, caseRecord);
    return;
  }

  if (req.method === "GET" && url.pathname.startsWith("/ledger/entries/")) {
    const transferId = url.pathname.replace("/ledger/entries/", "");
    sendJson(res, 200, {
      transferId,
      entries: listLedgerEntriesByTransferId(transferId),
    });
    return;
  }

  if (req.method === "GET" && url.pathname.startsWith("/ledger/entry/")) {
    const ledgerEntryId = url.pathname.replace("/ledger/entry/", "");
    const entry = getLedgerEntryById(ledgerEntryId);
    if (!entry) {
      sendJson(res, 404, { error: "ledger_entry_not_found" });
      return;
    }

    sendJson(res, 200, entry);
    return;
  }

  if (req.method === "GET" && url.pathname.startsWith("/reconciliation/")) {
    const transferId = url.pathname.replace("/reconciliation/", "");
    sendJson(res, 200, reconcileTransferEntries(transferId));
    return;
  }

  sendJson(res, 404, { error: "not_found" });
}
