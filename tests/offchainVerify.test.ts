import { Keypair } from '@stellar/stellar-sdk';
import { verifyOffchainPayload } from '../src';

describe('verifyOffchainPayload', () => {
  it('verifies a valid Ed25519 signature over a string payload', () => {
    const kp = Keypair.random();
    const payload = 'authorize-session:nonce-123';
    const sig = kp.sign(Buffer.from(payload, 'utf8')).toString('base64');

    const res = verifyOffchainPayload(kp.publicKey(), payload, sig);
    expect(res.valid).toBe(true);
    expect(res.publicKey).toBe(kp.publicKey());
  });

  it('rejects a tampered payload', () => {
    const kp = Keypair.random();
    const sig = kp.sign(Buffer.from('original', 'utf8')).toString('base64');

    const res = verifyOffchainPayload(kp.publicKey(), 'tampered', sig);
    expect(res.valid).toBe(false);
  });

  it('rejects an invalid public key', () => {
    const res = verifyOffchainPayload('invalid-key', 'hello', 'AAAA');
    expect(res.valid).toBe(false);
  });
});
