import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const manifestPath = path.resolve(process.cwd(), process.env.ARTIFACT_MANIFEST ?? ".ci/artifacts/manifest.json");
const publicKeyPath = path.resolve(process.cwd(), ".ci", "keys", "artifact-signing-public.pem");

if (!fs.existsSync(manifestPath)) {
  console.error(`Verify failed: manifest missing at ${manifestPath}`);
  process.exit(1);
}
if (!fs.existsSync(publicKeyPath)) {
  console.error(`Verify failed: public key missing at ${publicKeyPath}`);
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const signaturePath = `${manifest.artifactPath}.sig`;
if (!fs.existsSync(signaturePath)) {
  console.error(`Verify failed: signature missing at ${signaturePath}`);
  process.exit(1);
}

const publicKey = fs.readFileSync(publicKeyPath, "utf8");
const signature = fs.readFileSync(signaturePath, "utf8").trim();

const verifier = crypto.createVerify("RSA-SHA256");
verifier.update(manifest.sha256);
verifier.end();

const valid = verifier.verify(publicKey, signature, "base64");
if (!valid) {
  console.error("Verify failed: signature mismatch for artifact digest.");
  process.exit(1);
}

console.log(`Verified signed artifact: ${manifest.artifactName}`);
