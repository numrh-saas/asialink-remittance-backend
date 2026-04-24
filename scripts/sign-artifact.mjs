import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const manifestPath = path.resolve(process.cwd(), process.env.ARTIFACT_MANIFEST ?? ".ci/artifacts/manifest.json");
if (!fs.existsSync(manifestPath)) {
  console.error(`Sign failed: artifact manifest not found at ${manifestPath}`);
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const keyDir = path.resolve(process.cwd(), ".ci", "keys");
fs.mkdirSync(keyDir, { recursive: true });

const privateKeyPath = path.join(keyDir, "artifact-signing-private.pem");
const publicKeyPath = path.join(keyDir, "artifact-signing-public.pem");

if (!fs.existsSync(privateKeyPath) || !fs.existsSync(publicKeyPath)) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  fs.writeFileSync(privateKeyPath, privateKey, { mode: 0o600 });
  fs.writeFileSync(publicKeyPath, publicKey, { mode: 0o644 });
}

const privateKey = fs.readFileSync(privateKeyPath, "utf8");
const signer = crypto.createSign("RSA-SHA256");
signer.update(manifest.sha256);
signer.end();
const signature = signer.sign(privateKey, "base64");

const signaturePath = `${manifest.artifactPath}.sig`;
fs.writeFileSync(signaturePath, `${signature}\n`);

const attestation = {
  issuer: "asialink-ci",
  artifactName: manifest.artifactName,
  artifactSha256: manifest.sha256,
  signaturePath,
  signedAt: new Date().toISOString(),
};

const attestationPath = path.resolve(process.cwd(), ".ci", "artifacts", "attestation.json");
fs.writeFileSync(attestationPath, `${JSON.stringify(attestation, null, 2)}\n`);

console.log(`Signed artifact digest for ${manifest.artifactName}`);
console.log(`Signature: ${signaturePath}`);
console.log(`Attestation: ${attestationPath}`);
