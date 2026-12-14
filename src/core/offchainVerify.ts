import { Keypair } from '@stellar/stellar-sdk';

export interface OffchainPayloadVerificationResult {
  valid: boolean;
  publicKey: string;
  reason?: string;
}

/**
 * Verifies an Ed25519 signature over an off-chain payload (UTF-8 string or raw bytes)
 * against a Stellar public key (G...).
 */
export function verifyOffchainPayload(
  publicKey: string,
  payload: string | Uint8Array,
  signatureBase64: string
): OffchainPayloadVerificationResult {
  if (!publicKey || !publicKey.startsWith('G')) {
    return { valid: false, publicKey, reason: 'Invalid Stellar public key' };
  }
  if (!signatureBase64) {
    return { valid: false, publicKey, reason: 'Missing signature' };
  }

  try {
    const keypair = Keypair.fromPublicKey(publicKey);
    const data =
      typeof payload === 'string' ? Buffer.from(payload, 'utf8') : Buffer.from(payload);
    const sig = Buffer.from(signatureBase64, 'base64');
    const valid = keypair.verify(data, sig);
    return valid
      ? { valid: true, publicKey }
      : { valid: false, publicKey, reason: 'Signature verification failed' };
  } catch (err) {
    return {
      valid: false,
      publicKey,
      reason: err instanceof Error ? err.message : 'Verification error',
    };
  }
}
