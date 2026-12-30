/** The signing keys of the releases and of the plugin registry: one way to make them, one way to read their public half. */
import crypto from 'node:crypto';
import fs from 'node:fs';

/** The public half as the instance reads it (base64 DER SPKI). */
export const publicKeyOf = (privateKey) => crypto.createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).toString('base64');

/** Writes a new private key (PEM, mode 0600, never over an existing file). → the public key */
export function generateKeyFile(file) {
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  fs.writeFileSync(file, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600, flag: 'wx' });
  return publicKeyOf(privateKey);
}
