const providerCredentialVault = new Map([
  ["gcash", Object.freeze({ apiKey: "sandbox-gcash", webhookSecret: "gcash-secret" })],
  ["paymaya", Object.freeze({ apiKey: "sandbox-paymaya", webhookSecret: "paymaya-secret" })],
  ["bkash", Object.freeze({ apiKey: "sandbox-bkash", webhookSecret: "bkash-secret" })],
  ["nagad", Object.freeze({ apiKey: "sandbox-nagad", webhookSecret: "nagad-secret" })],
  ["easypaisa", Object.freeze({ apiKey: "sandbox-easypaisa", webhookSecret: "easypaisa-secret" })],
  ["ovo", Object.freeze({ apiKey: "sandbox-ovo", webhookSecret: "ovo-secret" })],
]);

export function getProviderCredentials(providerId) {
  return providerCredentialVault.get(String(providerId ?? "").trim()) ?? null;
}

export function upsertProviderCredentials(providerId, credentials) {
  const id = String(providerId ?? "").trim();
  if (!id) {
    return { ok: false, error: "provider_id_required" };
  }

  providerCredentialVault.set(
    id,
    Object.freeze({
      apiKey: String(credentials.apiKey ?? ""),
      webhookSecret: String(credentials.webhookSecret ?? ""),
    }),
  );
  return { ok: true };
}

export function listProviderCredentialMetadata() {
  return [...providerCredentialVault.keys()].map((providerId) => ({ providerId, configured: true }));
}
